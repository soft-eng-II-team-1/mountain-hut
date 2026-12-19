// MH-13 - Unit tests for employee reservation modifications
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const reservationDaoMock = {
    rearrangePeople: jest.fn(),
    addPeople: jest.fn(),
    updateRequirements: jest.fn(),
    getReservationDetails: jest.fn(),
};

const confirmationMock = {
    sendReservationConfirmation: jest.fn(),
};

// MH-14 notification: only mocked here, its behaviour is tested in receiveUpdates.routes.unit.test.js
const updateMock = {
    sendReservationUpdate: jest.fn(),
};

class ReservationError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

jest.unstable_mockModule('../../dao/ReservationDAO.js', () => ({
    default: reservationDaoMock,
    ReservationError,
}));
jest.unstable_mockModule('../../services/reservationConfirmation.js', () => confirmationMock);
jest.unstable_mockModule('../../services/reservationUpdate.js', () => updateMock);

const { default: reservationRoutes } = await import('../../routes/reservations.js');

const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { user_id: 'employee-1', role } : undefined;
    next();
});
app.use('/api', reservationRoutes);

const RESERVATION_ID = '44444444-4444-4444-8444-444444444444';
const TABLE_ID = '22222222-2222-4222-8222-222222222222';
const SECOND_TABLE_ID = '55555555-5555-4555-8555-555555555555';

const details = {
    reservation_id: RESERVATION_ID,
    people: 3,
    requirements: [],
    hiker: { user_id: '33333333-3333-4333-8333-333333333333', email: 'hiker@test.it' },
    tables: [{ table_id: TABLE_ID, seats_reserved: 3 }],
};

beforeEach(() => {
    jest.resetAllMocks();
    reservationDaoMock.rearrangePeople.mockResolvedValue({ changed: true });
    reservationDaoMock.addPeople.mockResolvedValue({ changed: true });
    reservationDaoMock.updateRequirements.mockResolvedValue({ changed: true });
    reservationDaoMock.getReservationDetails.mockResolvedValue(details);
    confirmationMock.sendReservationConfirmation.mockResolvedValue({ messageId: 'id' });
    updateMock.sendReservationUpdate.mockResolvedValue(true);
});

describe('MH-13 employee reservation modification routes', () => {
    it.each([
        ['tables', () => request(app).put(`/api/reservations/${RESERVATION_ID}/tables`).send({ tables: [{ table_id: TABLE_ID, seats_reserved: 3 }] })],
        ['people', () => request(app).put(`/api/reservations/${RESERVATION_ID}/people`).send({ people: 4 })],
        ['requirements', () => request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`).send({ requirements: [] })],
    ])('requires an employee for PUT /%s', async (_, call) => {
        await call().expect(401);
        await call().set('x-test-role', 'hiker').expect(403);
        await call().set('x-test-role', 'warden').expect(403);

        expect(reservationDaoMock.rearrangePeople).not.toHaveBeenCalled();
        expect(reservationDaoMock.addPeople).not.toHaveBeenCalled();
        expect(reservationDaoMock.updateRequirements).not.toHaveBeenCalled();
    });

    it('rearranges people and normalizes table IDs', async () => {
        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: [
                { table_id: TABLE_ID.toUpperCase(), seats_reserved: 2 },
                { table_id: SECOND_TABLE_ID, seats_reserved: 1 },
            ] })
            .expect(200);

        expect(reservationDaoMock.rearrangePeople).toHaveBeenCalledWith(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 2 },
            { table_id: SECOND_TABLE_ID, seats_reserved: 1 },
        ]);
        expect(reservationDaoMock.getReservationDetails).toHaveBeenCalledWith(RESERVATION_ID);
        expect(confirmationMock.sendReservationConfirmation).not.toHaveBeenCalled(); // MH-03 email is only for new bookings
        expect(res.body).toEqual({ ...details, changed: true, confirmation_sent: true });
    });

    it('adds people', async () => {
        await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
            .set('x-test-role', 'employee')
            .send({ people: 4 })
            .expect(200);

        expect(reservationDaoMock.addPeople).toHaveBeenCalledWith(RESERVATION_ID, 4);
    });

    it('updates requirements and trims descriptions', async () => {
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({ requirements: [
                { allergies: true, description: '  Nuts  ' },
                { allergies: false, description: ' Vegetarian ' },
            ] })
            .expect(200);

        expect(reservationDaoMock.updateRequirements).toHaveBeenCalledWith(RESERVATION_ID, [
            { allergies: true, description: 'Nuts' },
            { allergies: false, description: 'Vegetarian' },
        ]);
    });

    it('treats null requirements as an empty list', async () => {
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({ requirements: null })
            .expect(200);

        expect(reservationDaoMock.updateRequirements).toHaveBeenCalledWith(RESERVATION_ID, []);
    });

    it('reports changed false and notifies nobody when the modification changes nothing', async () => {
        reservationDaoMock.addPeople.mockResolvedValue({ changed: false });

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
            .set('x-test-role', 'employee')
            .send({ people: 3 })
            .expect(200);

        expect(res.body).toEqual({ ...details, changed: false, confirmation_sent: false });
        expect(updateMock.sendReservationUpdate).not.toHaveBeenCalled();
        expect(confirmationMock.sendReservationConfirmation).not.toHaveBeenCalled();
    });

    it('responds 422 for invalid reservation, table, people, and requirements data', async () => {
        await request(app).put('/api/reservations/abc/tables')
            .set('x-test-role', 'employee')
            .send({ tables: [{ table_id: TABLE_ID, seats_reserved: 3 }] })
            .expect(422);
        await request(app).put('/api/reservations/abc/people')
            .set('x-test-role', 'employee')
            .send({ people: 3 })
            .expect(422);
        await request(app).put('/api/reservations/abc/requirements')
            .set('x-test-role', 'employee')
            .send({ requirements: [] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: [{ table_id: TABLE_ID, seats_reserved: 0 }] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
            .set('x-test-role', 'employee')
            .send({ people: 0 })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({ requirements: [{ allergies: 'yes', description: 'Nuts' }] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({ requirements: [{ allergies: true, description: '   ' }] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({ requirements: [{ allergies: true, description: 'x'.repeat(501) }] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: [{ table_id: TABLE_ID, seats_reserved: 1 }, { table_id: TABLE_ID.toUpperCase(), seats_reserved: 2 }] })
            .expect(422);
        await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: 'invalid' })
            .expect(422);
        // people must be a JSON integer: numeric strings, decimals and booleans are rejected
        for (const people of [true, '4', '', 2.5, -1, null]) {
            await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
                .set('x-test-role', 'employee')
                .send({ people })
                .expect(422);
        }
        await request(app).put(`/api/reservations/${RESERVATION_ID}/requirements`)
            .set('x-test-role', 'employee')
            .send({})
            .expect(422);

        expect(reservationDaoMock.rearrangePeople).not.toHaveBeenCalled();
        expect(reservationDaoMock.addPeople).not.toHaveBeenCalled();
        expect(reservationDaoMock.updateRequirements).not.toHaveBeenCalled();
    });

    it.each([
        ['NOT_FOUND', 404],
        ['TOO_LATE', 400],
        ['INSUFFICIENT_SEATS', 400],
        ['INVALID_PEOPLE', 400],
        ['INVALID_REQUIREMENTS', 422],
        ['TABLE_NOT_FOUND', 404],
        ['CONCURRENT_UPDATE', 409],
    ])('maps DAO error %s to status %i', async (code, status) => {
        reservationDaoMock.addPeople.mockRejectedValue(new ReservationError(code, 'DAO message'));

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
            .set('x-test-role', 'employee')
            .send({ people: 4 })
            .expect(status);

        expect(res.body).toEqual({ error: 'DAO message' });
        expect(updateMock.sendReservationUpdate).not.toHaveBeenCalled();
    });

    it('maps an unknown DAO error code to 500', async () => {
        reservationDaoMock.addPeople.mockRejectedValue(new ReservationError('SOMETHING_NEW', 'DAO message'));

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/people`)
            .set('x-test-role', 'employee')
            .send({ people: 4 })
            .expect(500);

        expect(res.body).toEqual({ error: 'DAO message' });
    });

    it('responds 400 when the requested table allocation is invalid', async () => {
        reservationDaoMock.rearrangePeople.mockRejectedValue(
            new ReservationError('INVALID_ALLOCATION', 'Allocated seats must equal the reservation party size'),
        );

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: [{ table_id: TABLE_ID, seats_reserved: 2 }] })
            .expect(400);

        expect(res.body).toEqual({ error: 'Allocated seats must equal the reservation party size' });
        expect(confirmationMock.sendReservationConfirmation).not.toHaveBeenCalled();
    });

    it.each([
        ['tables', reservationDaoMock.rearrangePeople],
        ['people', reservationDaoMock.addPeople],
        ['requirements', reservationDaoMock.updateRequirements],
    ])('maps a no-tables error for the %s endpoint', async (endpoint, daoMock) => {
        daoMock.mockRejectedValue(new Error('No tables are assigned to this slot yet.'));

        const body = endpoint === 'tables'
            ? { tables: [{ table_id: TABLE_ID, seats_reserved: 3 }] }
            : endpoint === 'people'
                ? { people: 4 }
                : { requirements: [] };

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/${endpoint}`)
            .set('x-test-role', 'employee')
            .send(body)
            .expect(400);

        expect(res.body).toEqual({ error: 'No tables are assigned to this slot yet.' });
    });

    it('maps unexpected DAO errors to 500 for employee modifications', async () => {
        reservationDaoMock.rearrangePeople.mockRejectedValue(new Error('DB down'));

        const res = await request(app).put(`/api/reservations/${RESERVATION_ID}/tables`)
            .set('x-test-role', 'employee')
            .send({ tables: [{ table_id: TABLE_ID, seats_reserved: 3 }] })
            .expect(500);

        expect(res.body).toEqual({ error: 'DB down' });
    });

});
