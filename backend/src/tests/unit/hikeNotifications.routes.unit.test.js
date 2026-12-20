// MH-24: notification routes used by the staff pop-up.
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const daoMock = { getUnreadNotifications: jest.fn(), markNotificationRead: jest.fn() };
jest.unstable_mockModule('../../dao/HikeDAO.js', () => ({
    default: function HikeDAO() { return daoMock; },
    HikeError: class HikeError extends Error {},
}));
const { default: hikeRoutes } = await import('../../routes/hikes.js');

const app = express();
app.use(express.json());
// Authentication is exercised with real sessions in the integration suite.
app.use((req, res, next) => {
    const role = req.get('x-test-role') ?? 'none';
    req.isAuthenticated = () => role !== 'none';
    req.user = role !== 'none' ? { user_id: 'user-1', role } : undefined;
    next();
});
app.use('/api/hikes', hikeRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));

const NOTIFICATION_ID = '11111111-1111-4111-8111-111111111111';
const notification = {
    notification_id: NOTIFICATION_ID,
    stage: 'overdue_2_hours',
    created_at: '2026-07-15T18:00:00.000Z',
    email_sent_at: '2026-07-15T18:00:01.000Z',
    read_at: null,
    hike: { hike_id: 'hike-1', destination: 'Summit', completed: false, hiker: { name: 'Mario', surname: 'Rossi' } },
};
const readNotification = { notification_id: NOTIFICATION_ID, read_at: '2026-07-15T18:05:00.000Z' };

const getNotifications = (role) => request(app).get('/api/hikes/notifications').set('x-test-role', role);
const markRead = (role, id = NOTIFICATION_ID) =>
    request(app).patch(`/api/hikes/notifications/${id}/read`).set('x-test-role', role);

beforeEach(() => {
    jest.resetAllMocks();
    daoMock.getUnreadNotifications.mockResolvedValue([notification]);
    daoMock.markNotificationRead.mockResolvedValue(readNotification);
});

describe('GET /api/hikes/notifications - route unit tests', () => {
    it.each(['employee', 'warden'])('returns the unread notifications to a %s', async (role) => {
        const res = await getNotifications(role).expect(200);

        expect(res.body).toEqual([notification]);
    });

    it.each([['none', 401], ['hiker', 403]])('role %s receives %i', async (role, status) => {
        await getNotifications(role).expect(status);

        expect(daoMock.getUnreadNotifications).not.toHaveBeenCalled();
    });

    it('forwards unexpected errors', async () => {
        daoMock.getUnreadNotifications.mockRejectedValue(new Error('DB down'));

        await getNotifications('employee').expect(500);
    });
});

describe('PATCH /api/hikes/notifications/:notificationId/read - route unit tests', () => {
    it.each(['employee', 'warden'])('lets a %s mark a notification as read', async (role) => {
        const res = await markRead(role).expect(200);

        expect(daoMock.markNotificationRead).toHaveBeenCalledWith(NOTIFICATION_ID);
        expect(res.body).toEqual(readNotification);
    });

    it('returns 404 if the notification does not exist', async () => {
        daoMock.markNotificationRead.mockResolvedValue(null);

        const res = await markRead('employee').expect(404);

        expect(res.body).toEqual({ error: 'Notification not found' });
    });

    it('returns 422 if the id is not a UUID', async () => {
        const res = await markRead('employee', 'not-a-uuid').expect(422);

        expect(res.body.error).toContain('notificationId must be a valid UUID');
        expect(daoMock.markNotificationRead).not.toHaveBeenCalled();
    });

    it.each([['none', 401], ['hiker', 403]])('role %s receives %i', async (role, status) => {
        await markRead(role).expect(status);

        expect(daoMock.markNotificationRead).not.toHaveBeenCalled();
    });

    it('forwards unexpected errors', async () => {
        daoMock.markNotificationRead.mockRejectedValue(new Error('DB down'));

        await markRead('employee').expect(500);
    });
});
