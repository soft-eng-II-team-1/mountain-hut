import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const slotDaoMock = {
    getSlotsOccupancy: jest.fn(),
    getSlotOccupancy: jest.fn(),
};

class SlotError extends Error { constructor(code, message) { super(message); this.code = code; } }
jest.unstable_mockModule('../../dao/SlotDAO.js', () => ({
    default: function SlotDAO() { return slotDaoMock; },
    SlotError,
}));

const { default: slotRoutes } = await import('../../routes/slots.js');

// The "x-test-role" header replaces the passport session
const app = express();
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { role } : undefined;
    next();
});
app.use('/api/slots', slotRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));

const SLOT_ID = '11111111-1111-4111-8111-111111111111';
const occupancy = { slot_id: SLOT_ID, total_seats: 10, booked_seats: 4, remaining_seats: 6 };
const listUrl = '/api/slots/occupancy';
const slotUrl = `/api/slots/${SLOT_ID}/occupancy`;

beforeEach(() => {
    jest.resetAllMocks();
    slotDaoMock.getSlotsOccupancy.mockResolvedValue([occupancy]);
    slotDaoMock.getSlotOccupancy.mockResolvedValue(occupancy);
});

describe.each([
    ['GET /api/slots/occupancy', listUrl, 'getSlotsOccupancy', [occupancy]],
    ['GET /api/slots/:slotId/occupancy', slotUrl, 'getSlotOccupancy', occupancy],
])('%s', (_, url, method, expected) => {
    it('responds 200 to an employee', async () => {
        const res = await request(app).get(url).set('x-test-role', 'employee').expect(200);

        expect(res.body).toEqual(expected);
    });

    it('responds 401 if not logged in', async () => {
        await request(app).get(url).expect(401);

        expect(slotDaoMock[method]).not.toHaveBeenCalled();
    });

    it.each(['hiker', 'warden'])('responds 403 to a %s', async (role) => {
        await request(app).get(url).set('x-test-role', role).expect(403);

        expect(slotDaoMock[method]).not.toHaveBeenCalled();
    });

    it('responds 500 on unexpected errors', async () => {
        slotDaoMock[method].mockRejectedValue(new Error('DB down'));

        await request(app).get(url).set('x-test-role', 'employee').expect(500);
    });
});

describe('GET /api/slots/occupancy - period', () => {
    it('passes from and to as dates', async () => {
        const from = '2030-07-01T00:00:00.000Z';
        const to = '2030-07-08T00:00:00.000Z';

        await request(app).get(listUrl).query({ from, to }).set('x-test-role', 'employee').expect(200);

        expect(slotDaoMock.getSlotsOccupancy).toHaveBeenCalledWith(new Date(from), new Date(to));
    });

    it('responds 422 if from is not a date', async () => {
        await request(app).get(listUrl).query({ from: 'yesterday' }).set('x-test-role', 'employee').expect(422);

        expect(slotDaoMock.getSlotsOccupancy).not.toHaveBeenCalled();
    });
});

describe('GET /api/slots/:slotId/occupancy - slot id', () => {
    it('responds 404 if the slot does not exist', async () => {
        slotDaoMock.getSlotOccupancy.mockRejectedValue(new SlotError('SLOT_NOT_FOUND', 'Slot not found'));

        const res = await request(app).get(slotUrl).set('x-test-role', 'employee').expect(404);

        expect(res.body).toEqual({ error: 'Slot not found' });
    });

    it('responds 422 if the id is not a UUID', async () => {
        await request(app).get('/api/slots/abc/occupancy').set('x-test-role', 'employee').expect(422);

        expect(slotDaoMock.getSlotOccupancy).not.toHaveBeenCalled();
    });
});
