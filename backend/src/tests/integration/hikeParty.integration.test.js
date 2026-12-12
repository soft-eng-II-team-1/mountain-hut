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
const PASSWORD = 'password123';
const runId = crypto.randomUUID();
const users = {};
const userIds = () => Object.values(users).map((user) => user.user_id);

const giulia = { name: 'Giulia', surname: 'Bianchi', phone: '+39 3331112222' };
const luca = { name: 'Luca', surname: 'Verdi', phone: null };

const hikeBody = (party = {}, { startsIn = DAY } = {}) => {
    const start = Date.now() + startsIn;
    return {
        destination: 'Summit',
        route: 'Follow trail 10',
        waypoints: ['Lake'],
        date_time_start: new Date(start).toISOString(),
        date_time_end: new Date(start + 4 * HOUR).toISOString(),
        ...party,
    };
};

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

// hike inserted directly, to control states the API does not allow to create (started, completed)
const createHike = (key, { start = DAY, end = DAY + 4 * HOUR, completed = false, partySize = 1, people = [] } = {}) =>
    prisma.hike.create({
        data: {
            hike_id: crypto.randomUUID(),
            destination: 'Rifugio Quintino Sella',
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo'],
            date_time_start: new Date(Date.now() + start),
            date_time_end: new Date(Date.now() + end),
            completed,
            party_size: partySize,
            hiker_id: users[key].user_id,
            people: { create: people.map((p) => ({ id: crypto.randomUUID(), phone: null, ...p })) },
        },
    });

const storedHike = (hikeId) => prisma.hike.findUnique({ where: { hike_id: hikeId } });
const storedPeople = async (hikeId) => (await prisma.hike_people.findMany({
    where: { hike_id: hikeId },
    select: { name: true, surname: true, phone: true },
})).sort((a, b) => a.name.localeCompare(b.name));
const byName = (list) => [...list].sort((a, b) => a.name.localeCompare(b.name));
const patchParty = (agent, hikeId, payload) => agent.patch(`/api/hikes/${hikeId}/party`).send(payload);

beforeAll(async () => {
    const userDao = new UserDAO();
    for (const [key, role] of [['anna', 'hiker'], ['bruno', 'hiker'], ['employee', 'employee'], ['warden', 'warden']]) {
        users[key] = await userDao.createUser({
            name: 'Test', surname: key, role,
            email: `${key}.party.${runId}@test.it`, password: PASSWORD,
        });
    }
});

// companions are removed by the cascade on hike_people
afterEach(async () => {
    await prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });
});

afterAll(async () => {
    try {
        await prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });
        await prisma.user.deleteMany({ where: { user_id: { in: userIds() } } });
    } finally {
        await prisma.$disconnect();
    }
});

describe('MH-23 - party information at registration (POST /api/hikes)', () => {
    it('registers a hike without any party information as a solo hike', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody()).expect(201);

        expect(res.body).toMatchObject({ party_size: 1, people: [] });
        expect((await storedHike(res.body.hike_id)).party_size).toBe(1);
        expect(await storedPeople(res.body.hike_id)).toEqual([]);
    });

    it('saves the party size without companion details', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody({ party_size: 4 })).expect(201);

        expect(res.body).toMatchObject({ party_size: 4, people: [] });
        expect((await storedHike(res.body.hike_id)).party_size).toBe(4);
    });

    it('saves partial companion details (name, surname, optional phone)', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody({
            party_size: 4,
            people: [{ name: ' Giulia ', surname: 'Bianchi ', phone: '+39 3331112222' }, { name: 'Luca', surname: 'Verdi' }],
        })).expect(201);

        expect(res.body.party_size).toBe(4);
        expect(byName(res.body.people)).toEqual([giulia, luca]);
        expect(res.body.people[0]).not.toHaveProperty('hike_id');
        expect(await storedPeople(res.body.hike_id)).toEqual([giulia, luca]);
    });

    it('saves details for every companion (party_size - 1 people)', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody({ party_size: 3, people: [giulia, luca] })).expect(201);

        expect(await storedPeople(res.body.hike_id)).toEqual([giulia, luca]);
    });

    it('rejects more companions than party_size - 1 without saving the hike', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody({ party_size: 2, people: [giulia, luca] })).expect(422);

        expect(res.body).toEqual({ error: 'The number of companions cannot exceed party_size - 1' });
        expect(await prisma.hike.count({ where: { hiker_id: users.anna.user_id } })).toBe(0);
    });

    it('rejects companion details without a party size', async () => {
        const agent = await loginAs('anna');

        const res = await agent.post('/api/hikes').send(hikeBody({ people: [giulia] })).expect(422);

        expect(res.body).toEqual({ error: 'party_size is required when companion details are provided' });
        expect(await prisma.hike.count({ where: { hiker_id: users.anna.user_id } })).toBe(0);
    });

    it.each([
        ['an invalid party_size', { party_size: 0 }],
        ['a companion without surname', { party_size: 2, people: [{ name: 'Giulia' }] }],
        ['an invalid phone', { party_size: 2, people: [{ ...giulia, phone: 'call me' }] }],
    ])('rejects %s without saving the hike', async (_, party) => {
        const agent = await loginAs('anna');

        await agent.post('/api/hikes').send(hikeBody(party)).expect(422);

        expect(await prisma.hike.count({ where: { hiker_id: users.anna.user_id } })).toBe(0);
    });
});

describe('MH-23 - update party information (PATCH /api/hikes/:hikeId/party)', () => {
    it('updates party size and companions before departure and returns the hike', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 2, people: [giulia] });

        const res = await patchParty(agent, hike.hike_id, { party_size: 4, people: [giulia, luca] }).expect(200);

        expect(res.body).toMatchObject({ hike_id: hike.hike_id, completed: false, started: false, party_size: 4 });
        expect(byName(res.body.people)).toEqual([giulia, luca]);
        expect(res.body).not.toHaveProperty('hiker_id');
        expect((await storedHike(hike.hike_id)).party_size).toBe(4);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia, luca]);
    });

    it('adds party information to a hike registered without it', async () => {
        const agent = await loginAs('anna');
        const created = await agent.post('/api/hikes').send(hikeBody()).expect(201);

        await patchParty(agent, created.body.hike_id, { party_size: 3, people: [luca] }).expect(200);

        expect((await storedHike(created.body.hike_id)).party_size).toBe(3);
        expect(await storedPeople(created.body.hike_id)).toEqual([luca]);
    });

    it('changing only party_size keeps the known companions', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 3, people: [giulia] });

        const res = await patchParty(agent, hike.hike_id, { party_size: 5 }).expect(200);

        expect(res.body.party_size).toBe(5);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia]);
    });

    it('changing only people keeps the party size and replaces all the companions', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 3, people: [giulia] });

        await patchParty(agent, hike.hike_id, { people: [{ name: 'Luca', surname: 'Verdi', phone: '' }] }).expect(200);

        expect((await storedHike(hike.hike_id)).party_size).toBe(3);
        expect(await storedPeople(hike.hike_id)).toEqual([luca]);
    });

    it('an empty people list removes all the known companions', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 3, people: [giulia, luca] });

        const res = await patchParty(agent, hike.hike_id, { people: [] }).expect(200);

        expect(res.body.people).toEqual([]);
        expect(await storedPeople(hike.hike_id)).toEqual([]);
    });

    it('can be updated several times before departure', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna');

        await patchParty(agent, hike.hike_id, { party_size: 2, people: [giulia] }).expect(200);
        await patchParty(agent, hike.hike_id, { party_size: 3, people: [giulia, luca] }).expect(200);

        expect((await storedHike(hike.hike_id)).party_size).toBe(3);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia, luca]);
    });

    it('rejects a party size too small for the companions already stored, keeping the data', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 3, people: [giulia, luca] });

        await patchParty(agent, hike.hike_id, { party_size: 2 }).expect(422);

        expect((await storedHike(hike.hike_id)).party_size).toBe(3);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia, luca]);
    });

    it('rejects more companions than party_size - 1, keeping the data', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 2, people: [giulia] });

        await patchParty(agent, hike.hike_id, { people: [giulia, luca] }).expect(422);

        expect(await storedPeople(hike.hike_id)).toEqual([giulia]);
    });

    it('rejects the update once the hike has started (400), keeping the data', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { start: -HOUR, end: 3 * HOUR, partySize: 2, people: [giulia] });

        const res = await patchParty(agent, hike.hike_id, { party_size: 3, people: [giulia, luca] }).expect(400);

        expect(res.body).toEqual({ error: 'Party information can be saved only before the hike starts' });
        expect((await storedHike(hike.hike_id)).party_size).toBe(2);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia]);
    });

    it('rejects the update of a completed (cancelled) hike with 409', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { completed: true });

        const res = await patchParty(agent, hike.hike_id, { party_size: 3 }).expect(409);

        expect(res.body).toEqual({ error: 'Hike already completed' });
        expect((await storedHike(hike.hike_id)).party_size).toBe(1);
    });

    it('does not disclose or update another hiker’s hike', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('bruno', { partySize: 2, people: [giulia] });

        const res = await patchParty(agent, hike.hike_id, { party_size: 3, people: [luca] }).expect(404);

        expect(res.body).toEqual({ error: 'Hike not found' });
        expect((await storedHike(hike.hike_id)).party_size).toBe(2);
        expect(await storedPeople(hike.hike_id)).toEqual([giulia]);
    });

    it('returns 404 when the hike does not exist', async () => {
        const agent = await loginAs('anna');

        await patchParty(agent, crypto.randomUUID(), { party_size: 2 }).expect(404);
    });

    it('rejects a body without party_size or people', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna');

        const res = await patchParty(agent, hike.hike_id, {}).expect(422);

        expect(res.body.error).toContain('Provide party_size or people');
    });

    it('validates the hike id and requires an authenticated hiker', async () => {
        const anna = await loginAs('anna');
        const employee = await loginAs('employee');
        const warden = await loginAs('warden');
        const hike = await createHike('anna');

        await patchParty(request(app), hike.hike_id, { party_size: 3 }).expect(401);
        await patchParty(employee, hike.hike_id, { party_size: 3 }).expect(403);
        await patchParty(warden, hike.hike_id, { party_size: 3 }).expect(403);
        const res = await patchParty(anna, 'not-a-uuid', { party_size: 3 }).expect(422);

        expect(res.body.error).toContain('hikeId must be a valid UUID');
        expect((await storedHike(hike.hike_id)).party_size).toBe(1);
    });
});

describe('MH-23 - party information visible to the hut', () => {
    it('the hiker sees party size and companions in the current hike', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { partySize: 3, people: [giulia] });

        const res = await agent.get('/api/hikes/current').expect(200);

        expect(res.body).toMatchObject({ hike_id: hike.hike_id, party_size: 3, people: [giulia] });
    });

    it('the employee sees party size and companions of the active hikes', async () => {
        const employee = await loginAs('employee');
        const hike = await createHike('anna', { start: -HOUR, end: 3 * HOUR, partySize: 3, people: [giulia, luca] });

        const res = await employee.get('/api/hikes/active').expect(200);

        const active = res.body.find((h) => h.hike_id === hike.hike_id);
        expect(active.party_size).toBe(3);
        expect(byName(active.people)).toEqual([giulia, luca]);
    });

    it('companions are returned when the hike is completed', async () => {
        const agent = await loginAs('anna');
        const hike = await createHike('anna', { start: -HOUR, end: 3 * HOUR, partySize: 2, people: [giulia] });

        const res = await agent.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);

        expect(res.body).toMatchObject({ completed: true, party_size: 2, people: [giulia] });
    });
});
