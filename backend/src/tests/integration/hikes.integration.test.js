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

const MINUTE = 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const PASSWORD = 'password123';
const runId = crypto.randomUUID();
const users = {};
const hikeIds = {};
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

//login
const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};
const hikesOf = (key) => prisma.hike.findMany({ where: { hiker_id: users[key].user_id } });
const testHikesFilter = () => ({ hiker_id: { in: userIds() }, hike_id: { notIn: Object.values(hikeIds) } });
const removeTestHikes = () => prisma.hike.deleteMany({ where: testHikesFilter() });

const popularIds = [crypto.randomUUID(), crypto.randomUUID()];

//user in DB
const createUser = async (key, role, extra = {}) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex'); // same as UserDAO
    const user = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(),
            role,
            name: 'Test',
            surname: key,
            email: `${key}.${runId}@test.it`.toLowerCase(),
            hash,
            salt,
            ...extra,
        },
    });
    users[key] = user;
};

//hike in DB: startsIn / endsIn are relative to now
const createHike = async (key, hikerKey, startsIn, endsIn, extra = {}) => {
    const hike = await prisma.hike.create({
        data: {
            hike_id: crypto.randomUUID(),
            destination: `Destination ${key} ${runId}`,
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
            date_time_start: new Date(Date.now() + startsIn),
            date_time_end: new Date(Date.now() + endsIn),
            hiker_id: users[hikerKey].user_id,
            ...extra,
        },
    });
    hikeIds[key] = hike.hike_id;
};

//hike in DB for the MH-22 tests: returns the created hike, not tracked in hikeIds (so afterEach removes it)
const createOwnHike = (key, { start = -HOUR, end = HOUR, completed = false } = {}) => prisma.hike.create({
    data: {
        hike_id: crypto.randomUUID(),
        destination: 'Rifugio Quintino Sella',
        route: 'via the Chiaretto lake',
        waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
        date_time_start: new Date(Date.now() + start),
        date_time_end: new Date(Date.now() + end),
        completed,
        hiker_id: users[key].user_id,
    },
});

//the DB may already contain other hikes (seed): keep only the ones created by this test
const ownHikes = (list) => list.filter((h) => Object.values(hikeIds).includes(h.hike_id));
const findHike = (list, key) => list.find((h) => h.hike_id === hikeIds[key]);


beforeAll(async () => {
    const userDao = new UserDAO();
    for (const [key, role] of [['anna', 'hiker'], ['bruno', 'hiker'], ['employee', 'employee'], ['warden', 'warden']]) {
        users[key] = await userDao.createUser({
            name: 'Test', surname: key, role,
            email: `${key}.hikes.${runId}@test.it`, password: PASSWORD,
        });
    }

    await createUser('hiker', 'hiker', { phone: '+39 3331234567', emergency_contact: '+39 3339876543' });
    await createUser('hiker2', 'hiker');

    await createHike('active', 'hiker', -1 * HOUR, 3 * HOUR);                          // on the hike, back in 3h
    await createHike('activeSoon', 'hiker2', -2 * HOUR, 1 * HOUR);                     // on the hike, back in 1h
    await createHike('overdue', 'hiker2', -5 * HOUR, -30 * MINUTE);                    // should be back 30 min ago
    await createHike('justStarted', 'hiker', -1 * MINUTE, 3 * HOUR, { waypoints: [] }); // just departed, no waypoints
    await createHike('future', 'hiker', 1 * HOUR, 5 * HOUR);                           // not started yet
    await createHike('completed', 'hiker', -4 * HOUR, 1 * HOUR, { completed: true });  // declared finished
    await createHike('cancelled', 'hiker2', 2 * HOUR, 6 * HOUR, { completed: true });  // finished before starting (MH-22)

    // same expected return time for 'active' and 'justStarted', to check the tie-break on departure time
    await prisma.hike.update({
        where: { hike_id: hikeIds.justStarted },
        data: { date_time_end: (await prisma.hike.findUnique({ where: { hike_id: hikeIds.active } })).date_time_end },
    });  

    await prisma.popular_hike.createMany({ data: [
        { popular_hike_id: popularIds[0], destination: `Test A ${runId}`, route: 'Route A', waypoints: ['Lake'] },
        { popular_hike_id: popularIds[1], destination: `Test B ${runId}`, route: 'Route B', waypoints: [] },
    ] });
});

// Only this suite's users and hikes are touched
afterEach(async () => {
    await removeTestHikes();
});

afterAll(async () => {
    try {
        await prisma.popular_hike.deleteMany({ where: { popular_hike_id: { in: popularIds } } });
        await prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });
        await prisma.user.deleteMany({ where: { user_id: { in: userIds() } } });
    } finally {
        await prisma.$disconnect();
    }
});

describe('GET /api/hikes/current', () => {
    it('returns the hiker’s earliest uncompleted hike with its started state', async () => {
        const hiker = await loginAs('anna');
        const current = await createOwnHike('anna');
        await createOwnHike('anna', { start: DAY, end: 2 * DAY });
        await createOwnHike('anna', { start: -2 * DAY, end: -DAY, completed: true });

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
            party_size: 1,
            people: [],
        });
        expect(res.body).not.toHaveProperty('hiker_id');
    });

    it('returns null when the hiker has no uncompleted hike', async () => {
        const hiker = await loginAs('anna');
        await createOwnHike('anna', { completed: true });
        await createOwnHike('bruno');

        const res = await hiker.get('/api/hikes/current').expect(200);

        expect(res.body).toBeNull();
    });

    it('returns a planned hike with started set to false', async () => {
        const hiker = await loginAs('anna');
        const planned = await createOwnHike('anna', { start: DAY, end: 2 * DAY });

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
        const hiker = await loginAs('anna');
        const hike = await createOwnHike('anna');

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
        const hiker = await loginAs('anna');
        const hike = await createOwnHike('anna', { start: DAY, end: 2 * DAY });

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
        const hiker = await loginAs('anna');
        const hike = await createOwnHike('bruno');

        await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(404);

        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(false);
    });

    it('returns 409 when the hike is already completed', async () => {
        const hiker = await loginAs('anna');
        const hike = await createOwnHike('anna', { completed: true });

        const res = await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(409);

        expect(res.body).toEqual({ error: 'Hike already completed' });
    });

    it('returns 404 when the hike does not exist', async () => {
        const hiker = await loginAs('anna');
        let hikeId;
        do {
            hikeId = crypto.randomUUID();
        } while (await prisma.hike.findUnique({ where: { hike_id: hikeId } }));

        const res = await hiker.patch(`/api/hikes/${hikeId}/complete`).expect(404);

        expect(res.body).toEqual({ error: 'Hike not found' });
    });

    it('validates the hike id and requires an authenticated hiker', async () => {
        const hiker = await loginAs('anna');
        const employee = await loginAs('employee');
        const hike = await createOwnHike('anna');

        await request(app).patch(`/api/hikes/${hike.hike_id}/complete`).expect(401);
        await employee.patch(`/api/hikes/${hike.hike_id}/complete`).expect(403);

        const res = await hiker.patch('/api/hikes/not-a-uuid/complete').expect(422);
        expect(res.body.error).toContain('hikeId must be a valid UUID');
        expect((await prisma.hike.findUnique({ where: { hike_id: hike.hike_id } })).completed).toBe(false);
    });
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
            party_size: 1,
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

        expect(await prisma.hike.count({ where: testHikesFilter() })).toBe(0);
    });

    it.each(['employee', 'warden'])('does not allow a %s to register a hike', async (role) => {
        const agent = await loginAs(role);

        await agent.post('/api/hikes').send(body()).expect(403);

        expect(await prisma.hike.count({ where: testHikesFilter() })).toBe(0);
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

//ACTIVE HIKES FILTER
describe('GET /api/hikes/active - which hikes are active', () => {
    it('employee sees only started and not completed hikes, responds 200', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        const ids = ownHikes(res.body).map((h) => h.hike_id);
        expect(ids).toHaveLength(4);
        expect(ids).toEqual(expect.arrayContaining([
            hikeIds.active, hikeIds.activeSoon, hikeIds.overdue, hikeIds.justStarted,
        ]));
    });

    it('a hike whose departure time is in the future is not shown', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(findHike(res.body, 'future')).toBeUndefined();
    });

    it('a completed hike is not shown, even if declared finished before starting', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(findHike(res.body, 'completed')).toBeUndefined();
        expect(findHike(res.body, 'cancelled')).toBeUndefined();
    });

    it('an overdue hike (expected return time passed, not completed) is still shown', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(findHike(res.body, 'overdue')).toBeDefined();
    });

    it('a hike becomes active once its departure time is reached', async () => {
        const agent = await loginAs('employee');
        await prisma.hike.update({
            where: { hike_id: hikeIds.future },
            data: { date_time_start: new Date(Date.now() - MINUTE) },
        });

        try {
            const res = await agent.get('/api/hikes/active').expect(200);
            expect(findHike(res.body, 'future')).toBeDefined();
        } finally {
            await prisma.hike.update({
                where: { hike_id: hikeIds.future },
                data: { date_time_start: new Date(Date.now() + HOUR) },
            });
        }
    });
});

//RESPONSE CONTENT AND ORDER
describe('GET /api/hikes/active - response content', () => {
    it('returns destination, route, waypoints, times and hiker contacts', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(findHike(res.body, 'active')).toEqual({
            hike_id: hikeIds.active,
            destination: `Destination active ${runId}`,
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
            date_time_start: expect.any(String),
            date_time_end: expect.any(String),
            hiker: {
                user_id: users.hiker.user_id,
                name: 'Test',
                surname: 'hiker',
                email: users.hiker.email,
                phone: '+39 3331234567',
                emergency_contact: '+39 3339876543',
            },
            party_size: 1,
            people: [],
        });
    });

    it('does not expose completed, hiker_id or the hiker credentials', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        const hike = findHike(res.body, 'active');
        expect(hike).not.toHaveProperty('completed');
        expect(hike).not.toHaveProperty('hiker_id');
        expect(hike.hiker).not.toHaveProperty('hash');
        expect(hike.hiker).not.toHaveProperty('salt');
        expect(hike.hiker).not.toHaveProperty('role');
    });

    it('returns null contacts and empty waypoints when not provided', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(findHike(res.body, 'activeSoon').hiker.phone).toBeNull();
        expect(findHike(res.body, 'activeSoon').hiker.emergency_contact).toBeNull();
        expect(findHike(res.body, 'justStarted').waypoints).toEqual([]);
    });

    it('orders hikes by expected return time, ties broken by departure time', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get('/api/hikes/active').expect(200);

        expect(ownHikes(res.body).map((h) => h.hike_id)).toEqual([
            hikeIds.overdue,     // return -30 min
            hikeIds.activeSoon,  // return +1h
            hikeIds.active,      // return +3h, departed -1h
            hikeIds.justStarted, // return +3h, departed -1 min
        ]);
    });
});

//AUTHORIZATION TESTS
describe('GET /api/hikes/active - authorization', () => {
    it('responds 401 if not logged in', async () => {
        await request(app).get('/api/hikes/active').expect(401);
    });

    it('responds 403 if logged in as hiker', async () => {
        const agent = await loginAs('hiker');

        await agent.get('/api/hikes/active').expect(403);
    });

    it('responds 403 if logged in as warden', async () => {
        const agent = await loginAs('warden');

        await agent.get('/api/hikes/active').expect(403);
    });
});
