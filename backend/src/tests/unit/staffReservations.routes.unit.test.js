import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const reservationDaoMock = {
    getStaffReservations: jest.fn(),
    getStaffReservationDetails: jest.fn(),
};

class ReservationError extends Error { constructor(code, message) { super(message); this.code = code; } }
jest.unstable_mockModule('../../dao/ReservationDAO.js', () => ({ default: reservationDaoMock, ReservationError }));
jest.unstable_mockModule('../../services/reservationConfirmation.js', () => ({ sendReservationConfirmation: jest.fn() }));

const { default: reservationRoutes } = await import('../../routes/reservations.js');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { user_id: 'user-1', role } : undefined;
    next();
});
app.use('/api', reservationRoutes);

const RESERVATION_ID = '44444444-4444-4444-8444-444444444444';
const listUrl = '/api/reservations';
const detailsUrl = `/api/reservations/staff/${RESERVATION_ID}`;
const reservation = { reservation_id: RESERVATION_ID, people: 3 };

beforeEach(() => {
    jest.resetAllMocks();
    reservationDaoMock.getStaffReservations.mockResolvedValue([reservation]);
    reservationDaoMock.getStaffReservationDetails.mockResolvedValue(reservation);
});

describe.each([
    ['GET /api/reservations', listUrl, 'getStaffReservations', [reservation]],
    ['GET /api/reservations/staff/:reservationId', detailsUrl, 'getStaffReservationDetails', reservation],
])('%s', (_, url, method, expected) => {
    it.each(['employee', 'warden'])('responds 200 to the %s', async (role) => {
        const res = await request(app).get(url).set('x-test-role', role).expect(200);

        expect(res.body).toEqual(expected);
    });

    it('responds 401 if not logged in', async () => {
        await request(app).get(url).expect(401);

        expect(reservationDaoMock[method]).not.toHaveBeenCalled();
    });

    it('responds 403 to a hiker', async () => {
        await request(app).get(url).set('x-test-role', 'hiker').expect(403);

        expect(reservationDaoMock[method]).not.toHaveBeenCalled();
    });

    it('responds 500 on unexpected errors', async () => {
        reservationDaoMock[method].mockRejectedValue(new Error('DB down'));

        const res = await request(app).get(url).set('x-test-role', 'employee').expect(500);

        expect(res.body).toEqual({ error: 'DB down' });
    });
});

describe('GET /api/reservations/staff/:reservationId - reservation id', () => {
    it('responds 404 if the reservation does not exist', async () => {
        reservationDaoMock.getStaffReservationDetails.mockResolvedValue(null);

        const res = await request(app).get(detailsUrl).set('x-test-role', 'employee').expect(404);

        expect(res.body).toEqual({ error: 'Reservation not found' });
    });

    it('responds 422 if the id is not a UUID', async () => {
        const res = await request(app).get('/api/reservations/staff/abc').set('x-test-role', 'employee').expect(422);

        expect(res.body.errors.map((e) => e.field)).toEqual(['reservationId']);
        expect(reservationDaoMock.getStaffReservationDetails).not.toHaveBeenCalled();
    });
});
