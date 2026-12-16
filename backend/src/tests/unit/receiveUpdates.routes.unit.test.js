// MH-14 - Receive updates: unit tests of the notification sent by the employee routes of MH-13
//   PUT /api/reservations/:reservationId/tables | /people | /requirements
// Only the notification is tested here; the changes themselves are MH-13 (employeeModifyReservation tests)
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const reservationDaoMock = {
    rearrangePeople: jest.fn(),
    addPeople: jest.fn(),
    updateRequirements: jest.fn(),
    getReservationDetails: jest.fn(),
};
const updateMock = {
    sendReservationUpdate: jest.fn(),
};

class ReservationError extends Error { constructor(code, message) { super(message); this.code = code; } }
jest.unstable_mockModule('../../dao/ReservationDAO.js', () => ({ default: reservationDaoMock, ReservationError }));
jest.unstable_mockModule('../../services/reservationConfirmation.js', () => ({ sendReservationConfirmation: jest.fn() }));
jest.unstable_mockModule('../../services/reservationUpdate.js', () => updateMock);

const { default: reservationRoutes } = await import('../../routes/reservations.js');

// The "x-test-role" header replaces the passport session (as in changeBooking.routes.unit.test.js)
const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { user_id: '33333333-3333-4333-8333-333333333333', role } : undefined;
    next();
});
app.use('/api', reservationRoutes);

const RESERVATION_ID = '44444444-4444-4444-8444-444444444444';
const TABLE_ID = '55555555-5555-4555-8555-555555555555';

const before = { reservation_id: RESERVATION_ID, people: 2, requirements: [], hiker: { email: 'anna@test.it' } };
const after = { reservation_id: RESERVATION_ID, people: 4, requirements: [], hiker: { email: 'anna@test.it' } };

// One request for each employee change of MH-13, with the DAO method it uses
const changes = {
    tables: { dao: 'rearrangePeople', body: { tables: [{ table_id: TABLE_ID, seats_reserved: 2 }] } },
    people: { dao: 'addPeople', body: { people: 4 } },
    requirements: { dao: 'updateRequirements', body: { requirements: [{ allergies: true, description: 'Nuts' }] } },
};
const put = (change) => request(app).put(`/api/reservations/${RESERVATION_ID}/${change}`)
    .set('x-test-role', 'employee').send(changes[change].body);

beforeEach(() => {
    jest.resetAllMocks();
    for (const { dao } of Object.values(changes)) {
        reservationDaoMock[dao].mockResolvedValue({ changed: true });
    }
    // first call: before the change, second call: after the change
    reservationDaoMock.getReservationDetails.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
    updateMock.sendReservationUpdate.mockResolvedValue(true);
});

describe('Notification of the changes made by an employee', () => {
    it.each(Object.keys(changes))('PUT /%s notifies the hiker with the reservation before and after the change', async (change) => {
        const res = await put(change).expect(200);

        expect(reservationDaoMock[changes[change].dao]).toHaveBeenCalled();
        expect(updateMock.sendReservationUpdate).toHaveBeenCalledTimes(1);
        expect(updateMock.sendReservationUpdate).toHaveBeenCalledWith(before, after);
        expect(res.body).toEqual({ ...after, changed: true, confirmation_sent: true });
    });

    it('does not notify the hiker when nothing changed', async () => {
        reservationDaoMock.addPeople.mockResolvedValue({ changed: false });

        const res = await put('people').expect(200);

        expect(res.body).toMatchObject({ changed: false, confirmation_sent: false });
        expect(updateMock.sendReservationUpdate).not.toHaveBeenCalled();
    });

    it('responds confirmation_sent: false when the email was not sent (temporary contact or SMTP failure)', async () => {
        updateMock.sendReservationUpdate.mockResolvedValue(false);

        const res = await put('requirements').expect(200);

        expect(res.body).toMatchObject({ changed: true, confirmation_sent: false });
    });

    it('does not notify the hiker when the change is refused', async () => {
        reservationDaoMock.addPeople.mockRejectedValue(new ReservationError('INSUFFICIENT_SEATS', 'Insufficient seats'));

        await put('people').expect(400);

        expect(updateMock.sendReservationUpdate).not.toHaveBeenCalled();
    });
});
