import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { prisma } from '../../../prisma.client.ts';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const stamp = Date.now();
const PASSWORD = 'password123';

const users = {};
const hikeIds = {};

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
            email: `${key}.${stamp}@test.it`.toLowerCase(),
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
            destination: `Destination ${key} ${stamp}`,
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

//login
const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

//the DB may already contain other hikes (seed): keep only the ones created by this test
const ownHikes = (body) => body.filter((h) => Object.values(hikeIds).includes(h.hike_id));
const findHike = (body, key) => body.find((h) => h.hike_id === hikeIds[key]);

//beforeall
beforeAll(async () => {
    await createUser('employee', 'employee');
    await createUser('warden', 'warden');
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
});

//afterall: clean
afterAll(async () => {
    await prisma.hike.deleteMany({ where: { hike_id: { in: Object.values(hikeIds) } } });
    await prisma.user.deleteMany({ where: { user_id: { in: Object.values(users).map((u) => u.user_id) } } });
    await prisma.$disconnect();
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
            destination: `Destination active ${stamp}`,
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
