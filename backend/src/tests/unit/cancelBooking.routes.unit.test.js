import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const reservationDaoMock = {
    deleteReservation: jest.fn(),
};

const confirmationMock = {
    sendReservationConfirmation: jest.fn(),
};

class ReservationError extends Error { constructor(code, message) { super(message); this.code = code; } }
jest.unstable_mockModule('../../dao/ReservationDAO.js', () => ({ default: reservationDaoMock, ReservationError }));
jest.unstable_mockModule('../../services/reservationConfirmation.js', () => confirmationMock);

const { default: reservationRoutes } = await import('../../routes/reservations.js');

// The "x-test-role" header replaces the passport session
const USER_ID = '33333333-3333-4333-8333-333333333333';
const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { user_id: USER_ID, role } : undefined;
    next();
});
app.use('/api', reservationRoutes);

const RESERVATION_ID = '44444444-4444-4444-8444-444444444444';
const url = `/api/reservations/${RESERVATION_ID}`;

const cancel = (role = 'hiker') => request(app).delete(url).set('x-test-role', role);

beforeEach(() => {
    jest.resetAllMocks();
    reservationDaoMock.deleteReservation.mockResolvedValue(undefined);
});

describe('DELETE /api/reservations/:reservationId', () => {
    it('responds 401 if not logged in', async () => {
        await request(app).delete(url).expect(401);

        expect(reservationDaoMock.deleteReservation).not.toHaveBeenCalled();
    });

    it.each(['employee', 'warden'])('responds 403 to the role %s', async (role) => {
        await cancel(role).expect(403);

        expect(reservationDaoMock.deleteReservation).not.toHaveBeenCalled();
    });

    it('cancels the reservation of the logged hiker', async () => {
        const res = await cancel().expect(200);

        expect(res.body).toEqual({ message: 'Reservation deleted successfully' });
        expect(reservationDaoMock.deleteReservation).toHaveBeenCalledTimes(1);
        expect(reservationDaoMock.deleteReservation).toHaveBeenCalledWith(RESERVATION_ID, USER_ID);
    });

    it('takes the owner from the session and ignores the user_id sent by the client', async () => {
        await cancel().send({ user_id: '77777777-7777-4777-8777-777777777777' }).expect(200);

        expect(reservationDaoMock.deleteReservation).toHaveBeenCalledWith(RESERVATION_ID, USER_ID);
    });

    it.each(['abc', '42', `${RESERVATION_ID}0`])('responds 422 if the id is not a valid UUID (%s)', async (id) => {
        const res = await request(app).delete(`/api/reservations/${id}`).set('x-test-role', 'hiker').expect(422);

        expect(res.body.error).toContain('reservationId must be a valid UUID');
        expect(reservationDaoMock.deleteReservation).not.toHaveBeenCalled();
    });

    it('checks the role before the id', async () => {
        await request(app).delete('/api/reservations/abc').expect(401);
        await request(app).delete('/api/reservations/abc').set('x-test-role', 'employee').expect(403);
    });

    it.each([
        ['NOT_FOUND', 404],
        ['TOO_LATE', 400],
        ['UNKNOWN_CODE', 500],
    ])('maps the DAO error %s to status %i', async (code, status) => {
        reservationDaoMock.deleteReservation.mockRejectedValue(new ReservationError(code, 'message'));

        const res = await cancel().expect(status);

        expect(res.body).toEqual({ error: 'message' });
    });

    it('responds 500 on unexpected errors', async () => {
        reservationDaoMock.deleteReservation.mockRejectedValue(new Error('DB down'));

        const res = await cancel().expect(500);

        expect(res.body).toEqual({ error: 'DB down' });
    });
});
