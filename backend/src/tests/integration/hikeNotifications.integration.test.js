// MH-24. Set DATABASE_URL to the dedicated test database before running this suite.
import { jest } from '@jest/globals';
import crypto from 'node:crypto';

const sendMail = jest.fn();
const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { default: UserDAO } = await import('../../dao/UserDAO.js');
const { processOverdueHikes } = await import('../../services/overdueHikeWorker.js');
const { prisma } = await import('../../../prisma.client.ts');

const HOUR = 60 * 60 * 1000;
const PASSWORD = 'password123';
const runId = crypto.randomUUID();
const users = {};
const logger = { info: jest.fn(), error: jest.fn() };

// The worker checks every hike in the DB: these hikes are far in the past and the worker is run
// with a "now" of that period, so the other hikes in the DB (seed) are never overdue
const EXPECTED_RETURN = new Date('2001-07-15T16:00:00.000Z');
const runWorker = (hoursLate) =>
    processOverdueHikes({ now: new Date(EXPECTED_RETURN.getTime() + hoursLate * HOUR), logger });

const userIds = () => Object.values(users).map((user) => user.user_id);
const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};
const createHike = (key = 'anna', extra = {}) => prisma.hike.create({
    data: {
        hike_id: crypto.randomUUID(),
        destination: 'Summit',
        route: 'Follow trail 10',
        waypoints: ['Lake'],
        date_time_start: new Date(EXPECTED_RETURN.getTime() - 4 * HOUR),
        date_time_end: EXPECTED_RETURN,
        hiker_id: users[key].user_id,
        ...extra,
    },
});
const notificationsOf = (hike) => prisma.hike_notification.findMany({
    where: { hike_id: hike.hike_id }, orderBy: { stage: 'asc' },
});
const stagesOf = async (hike) => (await notificationsOf(hike)).map(({ stage }) => stage);
const emailsOf = (hike) => sendMail.mock.calls.map(([mail]) => mail).filter(({ text }) => text.includes(hike.hike_id));
const unreadOf = async (agent, hike) => {
    const res = await agent.get('/api/hikes/notifications').expect(200);
    return res.body.filter((notification) => notification.hike.hike_id === hike.hike_id);
};

// "Returned" notifications of other hikes still to be emailed: the worker handles them too, so they are restored
let foreignPending = [];

beforeAll(async () => {
    foreignPending = await prisma.hike_notification.findMany({ where: { stage: 'returned', email_sent_at: null } });
    const userDao = new UserDAO();
    for (const [key, role] of [['anna', 'hiker'], ['bruno', 'hiker'], ['employee', 'employee'], ['warden', 'warden']]) {
        users[key] = await userDao.createUser({
            name: 'Test', surname: key, role,
            email: `${key}.overdue.${runId}@test.it`, password: PASSWORD,
        });
    }
});

beforeEach(() => {
    sendMail.mockReset().mockResolvedValue({ messageId: 'test-message-id' });
});

// Only this suite's users and hikes are touched (notifications are deleted on cascade)
afterEach(async () => {
    await prisma.hike.deleteMany({ where: { hiker_id: { in: userIds() } } });
});

afterAll(async () => {
    try {
        for (const { notification_id, email_sent_at, attempts, last_error } of foreignPending) {
            await prisma.hike_notification.updateMany({
                where: { notification_id }, data: { email_sent_at, attempts, last_error },
            });
        }
        await prisma.user.deleteMany({ where: { user_id: { in: userIds() } } });
    } finally {
        await prisma.$disconnect();
    }
});

describe('MH-24 - overdue alerts', () => {
    it('does not alert before 2 hours from the expected return time', async () => {
        const hike = await createHike();

        await runWorker(1.99);

        expect(await notificationsOf(hike)).toEqual([]);
        expect(emailsOf(hike)).toEqual([]);
    });

    it('after 2 hours saves the notification and emails the warden', async () => {
        const hike = await createHike();

        await runWorker(2);

        expect(await notificationsOf(hike)).toEqual([expect.objectContaining({
            stage: 'overdue_2_hours', email_sent_at: expect.any(Date), read_at: null, attempts: 1, last_error: null,
        })]);
        const emails = emailsOf(hike);
        expect(emails).toHaveLength(1);
        expect(emails[0].to.split(', ')).toContain(users.warden.email);
        expect(emails[0].to).not.toContain(users.employee.email);
        expect(emails[0].subject).toBe('Mountain Hut - ALERT: Test anna overdue by 2 hours');
    });

    it('sends one new alert for each following hour and stops after 6 hours', async () => {
        const hike = await createHike();
        const sent = [];

        for (const hours of [2, 2.5, 3, 4, 5, 6, 7, 24]) {
            await runWorker(hours);
            sent.push(emailsOf(hike).length);
        }

        expect(sent).toEqual([1, 1, 2, 3, 4, 5, 5, 5]);
        expect(await stagesOf(hike)).toEqual([
            'overdue_2_hours', 'overdue_3_hours', 'overdue_4_hours', 'overdue_5_hours', 'overdue_6_hours',
        ]);
    });

    it('does not alert for a completed hike', async () => {
        const hike = await createHike('anna', { completed: true });

        await runWorker(6);

        expect(await notificationsOf(hike)).toEqual([]);
        expect(emailsOf(hike)).toEqual([]);
    });

    it('stores a failed email and sends it again at the next check', async () => {
        const hike = await createHike();
        sendMail.mockRejectedValue(new Error('SMTP down'));
        await runWorker(2);
        expect(await notificationsOf(hike)).toEqual([
            expect.objectContaining({ email_sent_at: null, attempts: 1, last_error: 'SMTP down' }),
        ]);

        sendMail.mockResolvedValue({ messageId: 'test-message-id' });
        await runWorker(2);

        expect(await notificationsOf(hike)).toEqual([
            expect.objectContaining({ email_sent_at: expect.any(Date), attempts: 2, last_error: null }),
        ]);
    });
});

describe('MH-24 - safe arrival of an overdue hiker', () => {
    it('stops the alerts, removes the hike from the active ones and tells warden and staff', async () => {
        const hike = await createHike();
        const hiker = await loginAs('anna');
        const employee = await loginAs('employee');
        const isActive = async () => (await employee.get('/api/hikes/active').expect(200))
            .body.some(({ hike_id }) => hike_id === hike.hike_id);
        await runWorker(2);
        expect(await isActive()).toBe(true);

        await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);

        expect(await isActive()).toBe(false);
        // the pop-up notification is available immediately, before the email is sent
        expect((await unreadOf(employee, hike)).map(({ stage }) => stage)).toContain('returned');

        await runWorker(6);
        await runWorker(6);

        expect(await stagesOf(hike)).toEqual(['overdue_2_hours', 'returned']);
        const emails = emailsOf(hike);
        expect(emails.map(({ subject }) => subject)).toEqual([
            'Mountain Hut - ALERT: Test anna overdue by 2 hours',
            'Mountain Hut - Hiker returned: Test anna is safe',
        ]);
        expect(emails[1].to.split(', ')).toContain(users.warden.email);
    });

    it('sends no "hiker returned" if no alert had been sent', async () => {
        const hike = await createHike();
        const hiker = await loginAs('anna');

        await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);
        await runWorker(6);

        expect(await notificationsOf(hike)).toEqual([]);
        expect(emailsOf(hike)).toEqual([]);
    });

    it('sends no "hiker returned" if the alert email never reached the warden', async () => {
        const hike = await createHike();
        const hiker = await loginAs('anna');
        sendMail.mockRejectedValue(new Error('SMTP down'));
        await runWorker(2);
        sendMail.mockReset().mockResolvedValue({ messageId: 'test-message-id' });

        await hiker.patch(`/api/hikes/${hike.hike_id}/complete`).expect(200);
        await runWorker(3);

        expect(await stagesOf(hike)).toEqual(['overdue_2_hours']);
        expect(emailsOf(hike)).toEqual([]);
    });

    it('does not stop the alerts of the other overdue hikers', async () => {
        const annaHike = await createHike('anna');
        const brunoHike = await createHike('bruno');
        const hiker = await loginAs('anna');
        await runWorker(2);

        await hiker.patch(`/api/hikes/${annaHike.hike_id}/complete`).expect(200);
        await runWorker(3);

        expect(await stagesOf(annaHike)).toEqual(['overdue_2_hours', 'returned']);
        expect(await stagesOf(brunoHike)).toEqual(['overdue_2_hours', 'overdue_3_hours']);
    });
});

describe('GET /api/hikes/notifications', () => {
    it.each(['employee', 'warden'])('returns the unread notifications to a %s', async (role) => {
        const hike = await createHike();
        await runWorker(2);
        const agent = await loginAs(role);

        expect(await unreadOf(agent, hike)).toEqual([{
            notification_id: expect.any(String),
            stage: 'overdue_2_hours',
            created_at: expect.any(String),
            email_sent_at: expect.any(String),
            read_at: null,
            hike: {
                hike_id: hike.hike_id,
                destination: hike.destination,
                route: hike.route,
                date_time_start: hike.date_time_start.toISOString(),
                date_time_end: hike.date_time_end.toISOString(),
                completed: false,
                hiker: { name: 'Test', surname: 'anna' },
            },
        }]);
    });

    it('requires an authenticated staff member', async () => {
        const hiker = await loginAs('anna');
        await request(app).get('/api/hikes/notifications').expect(401);
        await hiker.get('/api/hikes/notifications').expect(403);
    });
});

describe('PATCH /api/hikes/notifications/:notificationId/read', () => {
    it('marks only that notification as read, keeping the first reading time', async () => {
        const hike = await createHike();
        await runWorker(3);
        const [first, second] = await notificationsOf(hike);
        const employee = await loginAs('employee');
        const url = `/api/hikes/notifications/${first.notification_id}/read`;

        const res = await employee.patch(url).expect(200);

        expect(res.body).toEqual({ notification_id: first.notification_id, read_at: expect.any(String) });
        expect((await unreadOf(employee, hike)).map((n) => n.notification_id)).toEqual([second.notification_id]);
        expect((await employee.patch(url).expect(200)).body).toEqual(res.body);
    });

    it('returns 404 for an unknown notification and 422 for an invalid id', async () => {
        const employee = await loginAs('employee');

        const res = await employee.patch(`/api/hikes/notifications/${crypto.randomUUID()}/read`).expect(404);
        expect(res.body).toEqual({ error: 'Notification not found' });
        await employee.patch('/api/hikes/notifications/not-a-uuid/read').expect(422);
    });

    it('requires an authenticated staff member', async () => {
        const hike = await createHike();
        await runWorker(2);
        const [notification] = await notificationsOf(hike);
        const url = `/api/hikes/notifications/${notification.notification_id}/read`;
        const hiker = await loginAs('anna');

        await request(app).patch(url).expect(401);
        await hiker.patch(url).expect(403);

        expect((await notificationsOf(hike))[0].read_at).toBeNull();
    });
});
