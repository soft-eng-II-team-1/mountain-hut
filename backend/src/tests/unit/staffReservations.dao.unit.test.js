import { jest } from '@jest/globals';

const prismaMock = {
    reservation: { findUnique: jest.fn(), findMany: jest.fn() },
};

jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: ReservationDAO } = await import('../../dao/ReservationDAO.js');

const start = new Date('2030-07-01T12:00:00Z');
const end = new Date('2030-07-01T13:00:00Z');
const hiker = {
    user_id: 'user-1', name: 'Anna', surname: 'Bianchi', email: 'anna@example.com',
    phone: '+39 3331234567', emergency_contact: '+39 3337654321', notes: 'Asthma',
};

// Reservation as returned by prisma
const row = (overrides = {}) => ({
    reservation_id: 'res-1',
    people: 4,
    has_allergies: true,
    slot_id: 'slot-1',
    user_id: 'user-1',
    temporary_name: null,
    temporary_phone: null,
    slot: { slot_id: 'slot-1', date_time_start: start, date_time_end: end, menu: 'Polenta' },
    user: hiker,
    reservation_table: [
        { table_id: 'id-T10', seats_reserved: 1, table: { number: 'T10', seats: 6 } },
        { table_id: 'id-T2', seats_reserved: 3, table: { number: 'T2', seats: 4 } },
    ],
    reservation_requirement: [
        { allergies: false, description: 'Vegan' },
        { allergies: true, description: 'Nuts' },
    ],
    ...overrides,
});

const expected = {
    reservation_id: 'res-1',
    people: 4,
    requirements: [
        { allergies: true, description: 'Nuts' },
        { allergies: false, description: 'Vegan' },
    ],
    has_allergies: true,
    slot: { slot_id: 'slot-1', date_time_start: start, date_time_end: end },
    hiker,
    temporary_name: null,
    temporary_phone: null,
    tables: [
        { table_id: 'id-T2', number: 'T2', seats_reserved: 3, seats: 4 },
        { table_id: 'id-T10', number: 'T10', seats_reserved: 1, seats: 6 },
    ],
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('ReservationDAO.getStaffReservations', () => {
    it('returns all the details of the future reservations, without the menu', async () => {
        prismaMock.reservation.findMany.mockResolvedValue([row()]);

        const result = await ReservationDAO.getStaffReservations();

        expect(prismaMock.reservation.findMany.mock.calls[0][0]).toMatchObject({
            where: { slot: { date_time_start: { gte: expect.any(Date) } } },
            orderBy: [{ slot: { date_time_start: 'asc' } }, { reservation_id: 'asc' }],
        });
        expect(result).toEqual([expected]);
    });

    it('returns an empty array when there are no future reservations', async () => {
        prismaMock.reservation.findMany.mockResolvedValue([]);

        expect(await ReservationDAO.getStaffReservations()).toEqual([]);
    });
});

describe('ReservationDAO.getStaffReservationDetails', () => {
    it('returns all the details of the reservation, without the menu', async () => {
        prismaMock.reservation.findUnique.mockResolvedValue(row());

        const result = await ReservationDAO.getStaffReservationDetails('res-1');

        expect(prismaMock.reservation.findUnique.mock.calls[0][0].where).toEqual({ reservation_id: 'res-1' });
        expect(result).toEqual(expected);
    });

    it('returns the contact details of a temporary hiker', async () => {
        const contact = { temporary_name: 'Mario Rossi', temporary_phone: '+39 3330000000' };
        prismaMock.reservation.findUnique.mockResolvedValue(row({ user_id: null, user: null, ...contact }));

        const result = await ReservationDAO.getStaffReservationDetails('res-1');

        expect(result).toEqual({ ...expected, hiker: null, ...contact });
    });

    it('returns null when the reservation does not exist', async () => {
        prismaMock.reservation.findUnique.mockResolvedValue(null);

        expect(await ReservationDAO.getStaffReservationDetails('res-1')).toBeNull();
    });
});
