// MH-25: GET /api/hikes/overdue, with the DAO mocked.
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const daoMock = { getOverdueHikes: jest.fn() };
class HikeError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
jest.unstable_mockModule('../../dao/HikeDAO.js', () => ({
    default: function HikeDAO() { return daoMock; },
    HikeError,
}));
const { default: hikeRoutes } = await import('../../routes/hikes.js');

// The "x-test-role" header replaces the passport session, so the real isWarden middleware is used.
// Authentication with real sessions is exercised in the integration suite.
const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role') ?? 'none';
    req.isAuthenticated = () => role !== 'none';
    req.user = role !== 'none' ? { user_id: 'user-1', role } : undefined;
    next();
});
app.use('/api/hikes', hikeRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));

const overdueHike = {
    hike_id: 'hike-1',
    destination: 'Rifugio Quintino Sella',
    route: 'via the Chiaretto lake',
    waypoints: ['Viso Mozzo'],
    date_time_start: '2026-12-15T06:00:00.000Z',
    date_time_end: '2026-12-15T12:00:00.000Z',
    hiker: {
        user_id: 'hiker-1',
        name: 'Mario',
        surname: 'Rossi',
        email: 'mario.rossi@test.it',
        phone: '+39 3331234567',
        emergency_contact: '+39 3339876543',
        notes: null,
    },
    party_size: 2,
    people: [{ name: 'Giulia', surname: 'Bianchi', phone: null }],
};

const getOverdue = (role) => request(app).get('/api/hikes/overdue').set('x-test-role', role);

beforeEach(() => {
    jest.resetAllMocks();
    daoMock.getOverdueHikes.mockResolvedValue([overdueHike]);
});

describe('GET /api/hikes/overdue - route unit tests', () => {
    it('returns 200 with the overdue hikes to a warden', async () => {
        const res = await getOverdue('warden').expect(200);

        expect(res.body).toEqual([overdueHike]);
        expect(daoMock.getOverdueHikes).toHaveBeenCalledTimes(1);
    });

    it('returns 200 with an empty list when no hike is overdue', async () => {
        daoMock.getOverdueHikes.mockResolvedValue([]);

        const res = await getOverdue('warden').expect(200);

        expect(res.body).toEqual([]);
    });

    it('returns 401 if not logged in and 403 for hikers and employees, without querying the DAO', async () => {
        await getOverdue('none').expect(401);
        await getOverdue('hiker').expect(403);
        await getOverdue('employee').expect(403);

        expect(daoMock.getOverdueHikes).not.toHaveBeenCalled();
    });

    it('returns 500 when the DAO fails', async () => {
        daoMock.getOverdueHikes.mockRejectedValue(new Error('db down'));

        const res = await getOverdue('warden').expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});
