// MH-20: real app, login sessions, DAO and PostgreSQL. Only email delivery is mocked.
// Set DATABASE_URL to the dedicated test database before running this suite.
import { jest } from '@jest/globals';
import crypto from 'node:crypto';

const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail: jest.fn(async () => ({ messageId: 'test-message-id' })) })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { default: UserDAO } = await import('../../dao/UserDAO.js');
const { prisma } = await import('../../../prisma.client.ts');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const runId = crypto.randomUUID();
const users = {};
const userIds = () => Object.values(users).map((user) => user.user_id);
const body = ({ startsIn = DAY, waypoints = ['Lake', 'Mountain pass'] } = {}) => {
    const start = Date.now() + startsIn;
    return {
        destination: 'Summit',
        route: 'Follow trail 10',
        waypoints,
        date_time_start: new Date(start).toISOString(),
        date_time_end: new Date(start + 4 * HOUR).toISOString(),
    };
};

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login')
        .send({ email: users[key].email, password: 'password123' }).expect(200);
    return agent;
};
const hikesOf = (key) => prisma.hike.findMany({ where: { hiker_id: users[key].user_id } });
const removeTestHikes = () => prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });

const popularIds = [crypto.randomUUID(), crypto.randomUUID()];

beforeAll(async () => {
    const userDao = new UserDAO();
    for (const [key, role] of [['anna', 'hiker'], ['bruno', 'hiker'], ['employee', 'employee'], ['warden', 'warden']]) {
        users[key] = await userDao.createUser({
            name: 'Test', surname: key, role,
            email: `${key}.hikes.${runId}@test.it`, password: 'password123',
        });
    }

    await prisma.popular_hike.createMany({ data: [
        { popular_hike_id: popularIds[0], destination: `Test A ${runId}`, route: 'Route A', waypoints: ['Lake'] },
        { popular_hike_id: popularIds[1], destination: `Test B ${runId}`, route: 'Route B', waypoints: [] },
    ] });
});

// Only this suite's users and hikes are touched. Each test starts with no hikes.
afterEach(async () => {
    await removeTestHikes();
});

afterAll(async () => {
    try {
        await prisma.popular_hike.deleteMany({ where: { popular_hike_id: { in: popularIds } } });
        await removeTestHikes();
        await prisma.user.deleteMany({ where: { user_id: { in: userIds() } } });
    } finally {
        await prisma.$disconnect();
    }
});

describe('MH-20 - register a hike', () => {
    it('persists destination, route, ordered waypoints and times for the logged-in hiker', async () => {
        const agent = await loginAs('anna');
        const payload = body();

        const response = await agent.post('/api/hikes')
            .send({ ...payload, hiker_id: users.bruno.user_id }).expect(201);

        expect(response.body).toMatchObject({
            ...payload, hike_id: expect.any(String), hiker_id: users.anna.user_id, completed: false,
        });
        const saved = await prisma.hike.findUnique({ where: { hike_id: response.body.hike_id } });
        expect(saved).toEqual({
            ...payload, hike_id: response.body.hike_id, hiker_id: users.anna.user_id, completed: false,
            date_time_start: new Date(payload.date_time_start),
            date_time_end: new Date(payload.date_time_end),
        });
        expect(await hikesOf('bruno')).toEqual([]);
    });

    it('accepts and saves an empty waypoints array', async () => {
        const agent = await loginAs('anna');

        const response = await agent.post('/api/hikes').send(body({ waypoints: [] })).expect(201);

        expect(response.body.waypoints).toEqual([]);
        expect((await hikesOf('anna'))[0].waypoints).toEqual([]);
    });

    it('accepts registration five minutes before departure', async () => {
        const agent = await loginAs('anna');

        await agent.post('/api/hikes').send(body({ startsIn: 5 * 60 * 1000 })).expect(201);

        expect(await hikesOf('anna')).toHaveLength(1);
    });

    it('rejects a second overlapping hike and preserves the first registration', async () => {
        const agent = await loginAs('anna');
        const first = body();
        await agent.post('/api/hikes').send(first).expect(201);
        const before = await hikesOf('anna');

        await agent.post('/api/hikes').send({
            ...first, destination: 'Another summit',
            date_time_start: new Date(new Date(first.date_time_start).getTime() + HOUR).toISOString(),
        }).expect(409);

        expect(await hikesOf('anna')).toEqual(before);
    });

    it('allows a hike starting exactly when the previous hike ends', async () => {
        const agent = await loginAs('anna');
        const first = body();
        await agent.post('/api/hikes').send(first).expect(201);

        await agent.post('/api/hikes').send({
            ...first,
            date_time_start: first.date_time_end,
            date_time_end: new Date(new Date(first.date_time_end).getTime() + HOUR).toISOString(),
        }).expect(201);

        expect(await hikesOf('anna')).toHaveLength(2);
    });

    it('allows different hikers to register hikes at the same time', async () => {
        const anna = await loginAs('anna');
        const bruno = await loginAs('bruno');
        const payload = body();

        await anna.post('/api/hikes').send(payload).expect(201);
        await bruno.post('/api/hikes').send(payload).expect(201);

        expect(await hikesOf('anna')).toHaveLength(1);
        expect(await hikesOf('bruno')).toHaveLength(1);
    });

    it('rejects registration after departure without saving a hike', async () => {
        const agent = await loginAs('anna');

        await agent.post('/api/hikes').send(body({ startsIn: -HOUR })).expect(422);

        expect(await hikesOf('anna')).toEqual([]);
    });

    it('requires login', async () => {
        await request(app).post('/api/hikes').send(body()).expect(401);

        expect(await prisma.hike.count({ where: { hiker_id: { in: userIds() } } })).toBe(0);
    });

    it.each(['employee', 'warden'])('does not allow a %s to register a hike', async (role) => {
        const agent = await loginAs(role);

        await agent.post('/api/hikes').send(body()).expect(403);

        expect(await prisma.hike.count({ where: { hiker_id: { in: userIds() } } })).toBe(0);
    });
});

describe('MH-20 - popular hikes', () => {
    it('lists the popular hikes to a logged-in hiker', async () => {
        const agent = await loginAs('anna');
        const response = await agent.get('/api/hikes/popular').expect(200);

        expect(response.body).toEqual(expect.arrayContaining([
            { popular_hike_id: popularIds[0], destination: `Test A ${runId}`, route: 'Route A', waypoints: ['Lake'] },
            { popular_hike_id: popularIds[1], destination: `Test B ${runId}`, route: 'Route B', waypoints: [] },
        ]));
    });

    it('requires login', async () => {
        await request(app).get('/api/hikes/popular').expect(401);
    });

    it.each(['employee', 'warden'])('is not available to a %s', async (role) => {
        const agent = await loginAs(role);
        await agent.get('/api/hikes/popular').expect(403);
    });
});
