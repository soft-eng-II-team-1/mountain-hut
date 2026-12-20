// MH-24: isolate the DAO from PostgreSQL.
import { jest } from '@jest/globals';

const tx = {
    hike: { updateMany: jest.fn(), findUnique: jest.fn() },
    hike_notification: { findFirst: jest.fn(), upsert: jest.fn() },
};
const prismaMock = {
    $transaction: jest.fn(),
    hike_notification: { findMany: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() },
};
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: HikeDAO } = await import('../../dao/HikeDAO.js');
const dao = new HikeDAO();
const HOUR = 60 * 60 * 1000;

const hikeRow = (overrides = {}) => ({
    hike_id: 'hike-1',
    destination: 'Summit',
    route: 'Follow trail 10',
    waypoints: [],
    date_time_start: new Date(Date.now() - 8 * HOUR),
    date_time_end: new Date(Date.now() - 3 * HOUR),
    completed: true,
    hiker_id: 'hiker-1',
    ...overrides,
});

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.hike.updateMany.mockResolvedValue({ count: 1 });
    tx.hike.findUnique.mockResolvedValue(hikeRow());
    tx.hike_notification.findFirst.mockResolvedValue(null);
});

describe('HikeDAO.getUnreadNotifications', () => {
    it('returns the unread notifications, most recent first', async () => {
        const rows = [{ notification_id: 'n-1', stage: 'overdue_2_hours' }];
        prismaMock.hike_notification.findMany.mockResolvedValue(rows);

        await expect(dao.getUnreadNotifications()).resolves.toEqual(rows);

        const query = prismaMock.hike_notification.findMany.mock.calls[0][0];
        expect(query.where).toEqual({ read_at: null });
        expect(query.orderBy).toEqual({ created_at: 'desc' });
    });

    it('selects only the name of the hiker (no contacts or credentials)', async () => {
        await dao.getUnreadNotifications();

        const { select } = prismaMock.hike_notification.findMany.mock.calls[0][0];
        expect(select.hike.select.hiker).toEqual({ select: { name: true, surname: true } });
    });

    it('propagates database errors', async () => {
        prismaMock.hike_notification.findMany.mockRejectedValue(new Error('DB down'));

        await expect(dao.getUnreadNotifications()).rejects.toThrow('DB down');
    });
});

describe('HikeDAO.markNotificationRead', () => {
    it('sets read_at only if the notification is still unread and returns it', async () => {
        const saved = { notification_id: 'n-1', read_at: new Date() };
        prismaMock.hike_notification.findUnique.mockResolvedValue(saved);

        await expect(dao.markNotificationRead('n-1')).resolves.toEqual(saved);

        expect(prismaMock.hike_notification.updateMany).toHaveBeenCalledWith({
            where: { notification_id: 'n-1', read_at: null },
            data: { read_at: expect.any(Date) },
        });
        expect(prismaMock.hike_notification.findUnique).toHaveBeenCalledWith({
            where: { notification_id: 'n-1' },
            select: { notification_id: true, read_at: true },
        });
    });

    it('returns null if the notification does not exist', async () => {
        prismaMock.hike_notification.findUnique.mockResolvedValue(null);

        await expect(dao.markNotificationRead('missing')).resolves.toBeNull();
    });
});

describe('HikeDAO.completeHike - hiker returned notification', () => {
    it('looks for an overdue alert already emailed to the warden', async () => {
        await dao.completeHike('hike-1', 'hiker-1');

        expect(tx.hike_notification.findFirst.mock.calls[0][0].where).toEqual({
            hike_id: 'hike-1',
            stage: { in: ['overdue_2_hours', 'overdue_3_hours', 'overdue_4_hours', 'overdue_5_hours', 'overdue_6_hours'] },
            email_sent_at: { not: null },
        });
    });

    it('creates the returned notification if the warden had been alerted', async () => {
        tx.hike_notification.findFirst.mockResolvedValue({ notification_id: 'n-1' });

        await expect(dao.completeHike('hike-1', 'hiker-1')).resolves.toMatchObject({ completed: true, cancelled: false });

        expect(tx.hike_notification.upsert).toHaveBeenCalledTimes(1);
        expect(tx.hike_notification.upsert).toHaveBeenCalledWith({
            where: { hike_id_stage: { hike_id: 'hike-1', stage: 'returned' } },
            create: { notification_id: expect.any(String), hike_id: 'hike-1', stage: 'returned' },
            update: {},
        });
    });

    it('creates no notification if the warden had not been alerted', async () => {
        await dao.completeHike('hike-1', 'hiker-1');

        expect(tx.hike_notification.upsert).not.toHaveBeenCalled();
    });

    it('creates no notification when a hike not started yet is cancelled', async () => {
        tx.hike.findUnique.mockResolvedValue(hikeRow({
            date_time_start: new Date(Date.now() + HOUR), date_time_end: new Date(Date.now() + 2 * HOUR),
        }));

        await expect(dao.completeHike('hike-1', 'hiker-1')).resolves.toMatchObject({ cancelled: true });

        expect(tx.hike_notification.findFirst).not.toHaveBeenCalled();
        expect(tx.hike_notification.upsert).not.toHaveBeenCalled();
    });

    it('creates no notification if the hike was already completed', async () => {
        tx.hike.updateMany.mockResolvedValue({ count: 0 });

        await expect(dao.completeHike('hike-1', 'hiker-1')).rejects.toMatchObject({ code: 'ALREADY_COMPLETED' });

        expect(tx.hike_notification.upsert).not.toHaveBeenCalled();
    });

    it('throws NOT_FOUND if the hike disappears after the update', async () => {
        tx.hike.findUnique.mockResolvedValue(null);

        await expect(dao.completeHike('hike-1', 'hiker-1')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });
});
