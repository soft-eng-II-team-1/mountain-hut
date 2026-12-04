import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { prisma } from '../../../prisma.client.ts';

const PASSWORD = 'password123';
const stamp = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const users = {};

const createUser = async (key, role) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex');
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(),
            role,
            name: 'Test',
            surname: key,
            email: `${key}.${stamp}@test.it`.toLowerCase(),
            hash,
            salt,
        },
    });
};

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

const createHike = async (key, { start = -60 * 60 * 1000, end = 60 * 60 * 1000, completed = false } = {}) => {
    const date_time_start = new Date(Date.now() + start);
    return prisma.hike.create({
        data: {
            hike_id: crypto.randomUUID(),
            destination: 'Rifugio Quintino Sella',
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
            date_time_start,
            date_time_end: new Date(Date.now() + end),
            completed,
            hiker_id: users[key].user_id,
        },
    });
};

const removeTestHikes = () => prisma.hike.deleteMany({
    where: { hiker_id: { in: Object.values(users).map((user) => user.user_id) } },
});

beforeAll(async () => {
    await createUser('hiker', 'hiker');
    await createUser('other', 'hiker');
    await createUser('employee', 'employee');
});

beforeEach(async () => {
    await removeTestHikes();
});

afterAll(async () => {
    await removeTestHikes();
    await prisma.user.deleteMany({
        where: { user_id: { in: Object.values(users).map((user) => user.user_id) } },
    });
    await prisma.$disconnect();
});

describe('GET /api/hikes/current', () => {
    it('returns the hiker’s earliest uncompleted hike with its started state', async () => {
        const hiker = await loginAs('hiker');
        const current = await createHike('hiker');
        await createHike('hiker', { start: DAY, end: 2 * DAY });
        await createHike('hiker', { start: -2 * DAY, end: -DAY, completed: true });

        const res = await hiker.get('/api/hikes/current').expect(200);

        expect(res.body).toEqual({
            hike_id: current.hike_id,
            destination: current.destination,
            route: current.route,
            waypoints: current.waypoints,
            date_time_start: current.date_time_start.toISOString(),
            date_time_end: current.date_time_end.toISOString(),
            completed: false,
            started: true,
        });
        expect(res.body).not.toHaveProperty('hiker_id');
    });

    it('returns null when the hiker has no uncompleted hike', async () => {
        const hiker = await loginAs('hiker');
        await createHike('hiker', { completed: true });
        await createHike('other');

        const res = await hiker.get('/api/hikes/current').expect(200);

        expect(res.body).toBeNull();
    });

    it('returns a planned hike with started set to false', async () => {
        const hiker = await loginAs('hiker');
        const planned = await createHike('hiker', { start: DAY, end: 2 * DAY });

        const res = await hiker.get('/api/hikes/current').expect(200);

        expect(res.body).toMatchObject({
            hike_id: planned.hike_id,
            completed: false,
            started: false,
        });
    });

    it('requires an authenticated hiker', async () => {
        const employee = await loginAs('employee');
        await request(app).get('/api/hikes/current').expect(401);
        await employee.get('/api/hikes/current').expect(403);
    });
});

describe('PATCH /api/hikes/:hikeId/complete', () => {
    it('marks an ongoing hike completed and returns its updated state', async () => {
        const hiker = await loginAs('hiker');
        const hike = await createHike('hiker');

        const res = await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);

        expect(res.body).toMatchObject({
            hike_id: hike.hike_id,
            completed: true,
            started: true,
            cancelled: false,
        });
        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(true);
    });

    it('completes a hike that has not started yet as a cancellation', async () => {
        const hiker = await loginAs('hiker');
        const hike = await createHike('hiker', { start: DAY, end: 2 * DAY });

        const res = await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);

        expect(res.body).toMatchObject({
            hike_id: hike.hike_id,
            completed: true,
            started: false,
            cancelled: true,
        });
        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(true);
    });

    it('does not disclose or complete another hiker’s hike', async () => {
        const hiker = await loginAs('hiker');
        const hike = await createHike('other');

        await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(404);

        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(false);
    });

    it('returns 409 when the hike is already completed', async () => {
        const hiker = await loginAs('hiker');
        const hike = await createHike('hiker', { completed: true });

        const res = await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(409);

        expect(res.body).toEqual({ error: 'Hike already completed' });
    });

    it('returns 404 when the hike does not exist', async () => {
        const hiker = await loginAs('hiker');
        let hikeId;
        do {
            hikeId = crypto.randomUUID();
        } while (await prisma.hike.findUnique({ where: { hike_id: hikeId } }));

        const res = await hiker.patch(`/api/hikes/${hikeId}/complete`).expect(404);

        expect(res.body).toEqual({ error: 'Hike not found' });
    });

    it('validates the hike id and requires an authenticated hiker', async () => {
        const hiker = await loginAs('hiker');
        const employee = await loginAs('employee');
        const hike = await createHike('hiker');

        await request(app).patch(`/api/hikes/${hike.hike_id}/complete`).expect(401);
        await employee.patch(`/api/hikes/${hike.hike_id}/complete`).expect(403);

        const res = await hiker.patch('/api/hikes/not-a-uuid/complete').expect(422);
        expect(res.body.error).toContain('hikeId must be a valid UUID');
        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(false);
    });
});