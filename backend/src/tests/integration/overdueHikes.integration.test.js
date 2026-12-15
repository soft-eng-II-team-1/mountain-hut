// MH-25: the warden accesses route, party and emergency information of overdue hikes.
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
const { prisma } = await import('../../../prisma.client.ts');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const PASSWORD = 'password123';
const runId = crypto.randomUUID();
const users = {};
const hikeIds = {};
const userIds = () => Object.values(users).map((user) => user.user_id);

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

// user in DB, with the same password hashing as UserDAO
const createUser = async (key, role, extra = {}) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex');
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(),
            role,
            name: 'Test',
            surname: key,
            email: `${key}.overdue.${runId}@test.it`.toLowerCase(),
            hash,
            salt,
            ...extra,
        },
    });
};

// hike in DB: startsIn / endsIn are relative to now; people are the other party members
const createHike = async (key, hikerKey, startsIn, endsIn, { people = [], ...extra } = {}) => {
    const hike = await prisma.hike.create({
        data: {
            hike_id: crypto.randomUUID(),
            destination: `Destination ${key} ${runId}`,
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
            date_time_start: new Date(Date.now() + startsIn),
            date_time_end: new Date(Date.now() + endsIn),
            hiker_id: users[hikerKey].user_id,
            party_size: people.length + 1,
            people: { create: people.map((p) => ({ id: crypto.randomUUID(), ...p })) },
            ...extra,
        },
    });
    hikeIds[key] = hike.hike_id;
};

// the DB may already contain other hikes (seed): keep only the ones created by this suite
const ownHikes = (list) => list.filter((h) => Object.values(hikeIds).includes(h.hike_id));
const getOverdue = async (agent) => ownHikes((await agent.get('/api/hikes/overdue').expect(200)).body);

beforeAll(async () => {
    await createUser('warden', 'warden');
    await createUser('employee', 'employee');
    await createUser('mario', 'hiker', {
        phone: '+39 3331234567', emergency_contact: '+39 3339876543', notes: 'Asthmatic, carries an inhaler',
    });
    await createUser('luigi', 'hiker');

    await createHike('overdueParty', 'mario', -6 * HOUR, -2 * HOUR, {
        people: [
            { name: 'Giulia', surname: 'Bianchi', phone: '+39 3471112222' },
            { name: 'Paolo', surname: 'Verdi', phone: null },
        ],
    });
    await createHike('overdueSolo', 'luigi', -3 * HOUR, -10 * MINUTE);              // late by 10 minutes
    await createHike('active', 'mario', -HOUR, 3 * HOUR);                           // on the hike, not late
    await createHike('future', 'luigi', 2 * HOUR, 6 * HOUR);                        // not started yet
    await createHike('completedLate', 'luigi', -8 * HOUR, -5 * HOUR, { completed: true }); // came back late

    // overdue status does not depend on the notifications already sent
    await prisma.hike_notification.create({
        data: { notification_id: crypto.randomUUID(), stage: 'overdue_2_hours', hike_id: hikeIds.overdueParty },
    });
});

afterAll(async () => {
    try {
        // hike_people and hike_notification are removed in cascade
        await prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });
        await prisma.user.deleteMany({ where: { user_id: { in: userIds() } } });
    } finally {
        await prisma.$disconnect();
    }
});

describe('GET /api/hikes/overdue - which hikes are overdue', () => {
    it('warden sees only started, not completed hikes past the expected return time, most overdue first', async () => {
        const warden = await loginAs('warden');

        const hikes = await getOverdue(warden);

        // active, future and completed hikes are excluded; ordered by expected return time
        expect(hikes.map((h) => h.hike_id)).toEqual([hikeIds.overdueParty, hikeIds.overdueSolo]);
    });

    it('returns route, party and emergency information of the overdue party', async () => {
        const warden = await loginAs('warden');

        const [party, solo] = await getOverdue(warden);

        expect(party).toEqual({
            hike_id: hikeIds.overdueParty,
            destination: `Destination overdueParty ${runId}`,
            route: 'via the Chiaretto lake',
            waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
            date_time_start: expect.any(String),
            date_time_end: expect.any(String),
            hiker: {
                user_id: users.mario.user_id,
                name: 'Test',
                surname: 'mario',
                email: users.mario.email,
                phone: '+39 3331234567',
                emergency_contact: '+39 3339876543',
                notes: 'Asthmatic, carries an inhaler',
            },
            party_size: 3,
            people: expect.arrayContaining([
                { name: 'Giulia', surname: 'Bianchi', phone: '+39 3471112222' },
                { name: 'Paolo', surname: 'Verdi', phone: null },
            ]),
        });
        expect(party.people).toHaveLength(2);
        // a hiker alone, without emergency data, is still returned with empty values
        expect(solo).toMatchObject({
            party_size: 1,
            people: [],
            hiker: { phone: null, emergency_contact: null, notes: null },
        });
        expect(solo.hiker).not.toHaveProperty('hash');
        expect(solo.hiker).not.toHaveProperty('salt');
    });

    it('a hike becomes overdue once its return time passes and leaves the list when completed', async () => {
        const warden = await loginAs('warden');
        await prisma.hike.update({
            where: { hike_id: hikeIds.active },
            data: { date_time_end: new Date(Date.now() - MINUTE) },
        });

        expect((await getOverdue(warden)).map((h) => h.hike_id)).toContain(hikeIds.active);

        // the hiker declares the hike completed (MH-22)
        const mario = await loginAs('mario');
        await mario.patch(`/api/hikes/${hikeIds.active}/complete`).expect(200);

        expect((await getOverdue(warden)).map((h) => h.hike_id)).not.toContain(hikeIds.active);
    });
});

describe('GET /api/hikes/overdue - authorization', () => {
    it('responds 401 if not logged in and 403 for hikers and employees', async () => {
        await request(app).get('/api/hikes/overdue').expect(401);

        const hiker = await loginAs('mario');
        await hiker.get('/api/hikes/overdue').expect(403);

        const employee = await loginAs('employee');
        await employee.get('/api/hikes/overdue').expect(403);
    });
});
