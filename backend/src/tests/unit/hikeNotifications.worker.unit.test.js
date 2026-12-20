// MH-24: isolate the worker from PostgreSQL and from the mail server.
import { jest } from '@jest/globals';

const prismaMock = {
    hike: { findMany: jest.fn(), findFirst: jest.fn() },
    hike_notification: { findMany: jest.fn(), upsert: jest.fn(), update: jest.fn() },
    user: { findMany: jest.fn() },
};
const sendEmail = jest.fn();
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));
jest.unstable_mockModule('../../config/mailer.js', () => ({ sendEmail }));

const { processOverdueHikes, startOverdueHikeWorker, OVERDUE_HIKE_CHECK_INTERVAL_MS } =
    await import('../../services/overdueHikeWorker.js');

const HOUR = 60 * 60 * 1000;
const EXPECTED_RETURN = new Date('2026-07-15T16:00:00.000Z');
const STAGES = ['overdue_2_hours', 'overdue_3_hours', 'overdue_4_hours', 'overdue_5_hours', 'overdue_6_hours'];
const after = (hours) => new Date(EXPECTED_RETURN.getTime() + hours * HOUR);
const logger = { info: jest.fn(), error: jest.fn() };

const hike = {
    hike_id: 'hike-1',
    destination: 'Summit',
    route: 'Follow trail 10',
    waypoints: [],
    date_time_start: new Date(EXPECTED_RETURN.getTime() - 4 * HOUR),
    date_time_end: EXPECTED_RETURN,
    party_size: 1,
    hiker: { name: 'Mario', surname: 'Rossi', email: 'mario@test.it', phone: null, emergency_contact: null },
    people: [],
};
const returnedNotification = {
    notification_id: 'n-returned', hike_id: 'hike-1', stage: 'returned', email_sent_at: null,
    created_at: after(2.5), hike,
};

const upsertedStages = () => prismaMock.hike_notification.upsert.mock.calls.map(([{ create }]) => create.stage);
const subjects = () => sendEmail.mock.calls.map(([, subject]) => subject);
// the emails of the listed stages have already been sent
const alreadySent = (...sent) => prismaMock.hike_notification.upsert.mockImplementation(async ({ create }) => ({
    ...create, notification_id: `n-${create.stage}`, email_sent_at: sent.includes(create.stage) ? new Date() : null,
}));

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.hike.findMany.mockResolvedValue([hike]);
    prismaMock.hike.findFirst.mockResolvedValue({ hike_id: 'hike-1' });
    prismaMock.hike_notification.findMany.mockResolvedValue([]);
    prismaMock.user.findMany.mockResolvedValue([{ email: 'warden@test.it' }]);
    alreadySent();
});

describe('processOverdueHikes - overdue alerts', () => {
    it('looks only for uncompleted hikes whose expected return was at least 2 hours ago', async () => {
        const now = after(2);
        await processOverdueHikes({ now, logger });

        expect(prismaMock.hike.findMany.mock.calls[0][0].where).toEqual({
            completed: false, date_time_start: { lte: now }, date_time_end: { lte: EXPECTED_RETURN },
        });
    });

    it('does nothing when there are no overdue hikes and no pending returns', async () => {
        prismaMock.hike.findMany.mockResolvedValue([]);

        await expect(processOverdueHikes({ logger })).resolves.toBe(0);

        expect(prismaMock.user.findMany).not.toHaveBeenCalled();
        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('creates the notification and emails the wardens when the 2 hours are reached', async () => {
        prismaMock.user.findMany.mockResolvedValue([{ email: 'w1@test.it' }, { email: 'w2@test.it' }]);

        await expect(processOverdueHikes({ now: after(2), logger })).resolves.toBe(1);

        expect(prismaMock.user.findMany.mock.calls[0][0].where).toEqual({ role: 'warden' });
        expect(prismaMock.hike_notification.upsert).toHaveBeenCalledTimes(1);
        expect(prismaMock.hike_notification.upsert).toHaveBeenCalledWith({
            where: { hike_id_stage: { hike_id: 'hike-1', stage: 'overdue_2_hours' } },
            create: { notification_id: expect.any(String), hike_id: 'hike-1', stage: 'overdue_2_hours' },
            update: {},
        });
        expect(sendEmail).toHaveBeenCalledTimes(1);
        expect(sendEmail).toHaveBeenCalledWith('w1@test.it, w2@test.it',
            'Mountain Hut - ALERT: Mario Rossi overdue by 2 hours', expect.any(String), expect.any(String));
    });

    it('counts the attempt, then marks the email as sent', async () => {
        await processOverdueHikes({ now: after(2), logger });

        expect(prismaMock.hike_notification.update.mock.calls.map(([args]) => args)).toEqual([
            { where: { notification_id: 'n-overdue_2_hours' }, data: { attempts: { increment: 1 }, last_error: null } },
            { where: { notification_id: 'n-overdue_2_hours' }, data: { email_sent_at: expect.any(Date), last_error: null } },
        ]);
    });

    it.each([
        ['just before 3 hours', 3 - 1 / HOUR, 1],
        ['at 3 hours', 3, 2],
        ['at 4 hours', 4, 3],
        ['at 5 hours', 5, 4],
        ['at 6 hours', 6, 5],
        ['after 6 hours', 30, 5],
    ])('%s only the stages already reached are due', async (_, hours, count) => {
        await processOverdueHikes({ now: after(hours), logger });

        expect(upsertedStages()).toEqual(STAGES.slice(0, count));
    });

    it('sends only the new alert when the previous ones have already been sent', async () => {
        alreadySent('overdue_2_hours');

        await expect(processOverdueHikes({ now: after(3), logger })).resolves.toBe(1);

        expect(subjects()).toEqual(['Mountain Hut - ALERT: Mario Rossi overdue by 3 hours']);
    });

    it('sends nothing more once all the alerts have been sent', async () => {
        alreadySent(...STAGES);

        await expect(processOverdueHikes({ now: after(10), logger })).resolves.toBe(0);

        expect(sendEmail).not.toHaveBeenCalled();
        expect(prismaMock.hike_notification.update).not.toHaveBeenCalled();
    });

    it('stops the alerts if the hiker marks the arrival while they are being sent', async () => {
        prismaMock.hike.findFirst.mockResolvedValueOnce({ hike_id: 'hike-1' }).mockResolvedValue(null);

        await expect(processOverdueHikes({ now: after(6), logger })).resolves.toBe(1);

        expect(upsertedStages()).toEqual(['overdue_2_hours']);
    });
});

describe('processOverdueHikes - hiker returned', () => {
    beforeEach(() => {
        prismaMock.hike.findMany.mockResolvedValue([]);
        prismaMock.hike_notification.findMany.mockResolvedValue([returnedNotification]);
    });

    it('emails the warden the pending returns, with the time the arrival was marked', async () => {
        await expect(processOverdueHikes({ now: after(3), logger })).resolves.toBe(1);

        expect(prismaMock.hike_notification.findMany.mock.calls[0][0].where)
            .toEqual({ stage: 'returned', email_sent_at: null });
        expect(subjects()).toEqual(['Mountain Hut - Hiker returned: Mario Rossi is safe']);
        expect(sendEmail.mock.calls[0][2]).toContain('Delay: 2 h 30 min');
    });

    it('does not send the email again if it has already been sent', async () => {
        alreadySent('returned');

        await expect(processOverdueHikes({ now: after(3), logger })).resolves.toBe(0);

        expect(sendEmail).not.toHaveBeenCalled();
    });
});

describe('processOverdueHikes - errors', () => {
    it.each([
        ['an Error', new Error('SMTP down'), 'SMTP down'],
        ['a plain value', 'timeout', 'timeout'],
    ])('stores the failure (%s) without marking the email as sent', async (_, failure, message) => {
        sendEmail.mockRejectedValue(failure);

        await expect(processOverdueHikes({ now: after(2), logger })).resolves.toBe(0);

        expect(prismaMock.hike_notification.update).toHaveBeenLastCalledWith({
            where: { notification_id: 'n-overdue_2_hours' }, data: { last_error: message },
        });
        expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('a failed email does not block the following ones', async () => {
        sendEmail.mockRejectedValueOnce(new Error('SMTP down'));

        await expect(processOverdueHikes({ now: after(3), logger })).resolves.toBe(1);

        expect(sendEmail).toHaveBeenCalledTimes(2);
    });

    it('fails if there is no warden to notify', async () => {
        prismaMock.user.findMany.mockResolvedValue([]);

        await expect(processOverdueHikes({ now: after(2), logger })).rejects.toThrow('no warden email addresses');

        expect(sendEmail).not.toHaveBeenCalled();
    });

    it('can run again after a failure', async () => {
        prismaMock.hike.findMany.mockRejectedValueOnce(new Error('DB down'));

        await expect(processOverdueHikes({ now: after(2), logger })).rejects.toThrow('DB down');
        await expect(processOverdueHikes({ now: after(2), logger })).resolves.toBe(1);
    });

    it('skips a run while the previous one is still in progress', async () => {
        let finishSending;
        const sending = new Promise((resolve) => { finishSending = resolve; });
        sendEmail.mockReturnValue(sending);
        const firstRun = processOverdueHikes({ now: after(2), logger });

        await expect(processOverdueHikes({ now: after(2), logger })).resolves.toBe(0);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(1);

        finishSending();
        await expect(firstRun).resolves.toBe(1);
        expect(sendEmail).toHaveBeenCalledTimes(1);
    });
});

describe('startOverdueHikeWorker', () => {
    let stop;

    beforeEach(() => {
        jest.useFakeTimers({ now: after(2) });
    });

    afterEach(() => {
        stop?.();
        stop = undefined;
        jest.useRealTimers();
    });

    it('checks immediately and then every minute, until stopped', async () => {
        stop = startOverdueHikeWorker({ logger });
        await jest.advanceTimersByTimeAsync(0);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(1);
        expect(logger.info).toHaveBeenCalledWith('Sent 1 hike notification email(s)');

        expect(OVERDUE_HIKE_CHECK_INTERVAL_MS).toBe(60 * 1000);
        await jest.advanceTimersByTimeAsync(OVERDUE_HIKE_CHECK_INTERVAL_MS);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(2);

        stop();
        await jest.advanceTimersByTimeAsync(5 * OVERDUE_HIKE_CHECK_INTERVAL_MS);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(2);
    });

    it('logs a failed check and keeps running', async () => {
        const failure = new Error('DB down');
        prismaMock.hike.findMany.mockRejectedValueOnce(failure).mockResolvedValue([]);

        stop = startOverdueHikeWorker({ intervalMs: 1000, logger });
        await jest.advanceTimersByTimeAsync(1000);

        expect(logger.error).toHaveBeenCalledWith('Hike notification worker failed', failure);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(2);
        expect(logger.info).not.toHaveBeenCalled();
    });

    it('cannot be started twice, but can be restarted after being stopped', async () => {
        stop = startOverdueHikeWorker({ logger });
        expect(() => startOverdueHikeWorker({ logger })).toThrow('already running');
        await jest.advanceTimersByTimeAsync(0);

        stop();
        stop = startOverdueHikeWorker({ logger });
        await jest.advanceTimersByTimeAsync(0);
        expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(2);
    });

    it.each([0, -1, Number.NaN, Infinity])('rejects an interval of %p', (intervalMs) => {
        expect(() => startOverdueHikeWorker({ intervalMs, logger })).toThrow(RangeError);
    });
});
