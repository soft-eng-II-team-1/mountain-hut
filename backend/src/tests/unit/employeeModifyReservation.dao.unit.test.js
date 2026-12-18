// MH-13 - Unit tests for employee reservation modification DAO operations
import { jest } from '@jest/globals';

const tx = {
    slot: { findUnique: jest.fn() },
    reservation: {
        findUnique: jest.fn(),
        update: jest.fn(),
    },
    reservation_table: {
        findMany: jest.fn(),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
        update: jest.fn(),
    },
    slot_table: { findMany: jest.fn() },
    table: { count: jest.fn() },
};

const prismaMock = { $transaction: jest.fn() };

jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: ReservationDAO } = await import('../../dao/ReservationDAO.js');

const HOUR = 60 * 60 * 1000;
const RESERVATION_ID = 'res-1';
const SLOT_ID = 'slot-1';
const TABLE_ID = 'table-a';
const SECOND_TABLE_ID = 'table-b';

const reservation = ({ people = 3, requirements = [], tables = [
    { id: 'row-a', table_id: TABLE_ID, seats_reserved: 3 },
] } = {}) => ({
    reservation_id: RESERVATION_ID,
    slot_id: SLOT_ID,
    people,
    reservation_requirement: requirements,
    reservation_table: tables,
    slot: { slot_id: SLOT_ID, date_time_start: new Date(Date.now() + 24 * HOUR), date_time_end: new Date(Date.now() + 25 * HOUR) },
});

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.slot.findUnique.mockResolvedValue({
        slot_id: SLOT_ID,
        date_time_start: new Date(Date.now() + 24 * HOUR),
        date_time_end: new Date(Date.now() + 25 * HOUR),
    });
});

describe('ReservationDAO.rearrangePeople', () => {
    it('rejects a reservation that does not exist', async () => {
        tx.reservation.findUnique.mockResolvedValue(null);

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 3 },
        ])).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('changes a valid final allocation', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());
        tx.slot_table.findMany
            .mockResolvedValueOnce([
                { table_id: TABLE_ID },
                { table_id: SECOND_TABLE_ID },
            ])
            .mockResolvedValueOnce([
                { table_id: TABLE_ID, table: { table_id: TABLE_ID, seats: 4 } },
                { table_id: SECOND_TABLE_ID, table: { table_id: SECOND_TABLE_ID, seats: 2 } },
            ]);
        tx.reservation_table.findMany.mockResolvedValue([]);
        tx.reservation_table.createMany.mockResolvedValue({ count: 1 });

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 2 },
            { table_id: SECOND_TABLE_ID, seats_reserved: 1 },
        ])).resolves.toEqual({ changed: true });

        expect(tx.reservation_table.deleteMany).toHaveBeenCalledWith({ where: { reservation_id: RESERVATION_ID } });
        expect(tx.reservation_table.createMany).toHaveBeenCalledWith({
            data: [
                expect.objectContaining({ reservation_id: RESERVATION_ID, table_id: TABLE_ID, seats_reserved: 2 }),
                expect.objectContaining({ reservation_id: RESERVATION_ID, table_id: SECOND_TABLE_ID, seats_reserved: 1 }),
            ],
        });
    });

    it('returns changed false when the allocation is unchanged', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());
        tx.slot_table.findMany.mockResolvedValue([{ table_id: TABLE_ID }]);

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 3 },
        ])).resolves.toEqual({ changed: false });

        expect(tx.reservation_table.deleteMany).not.toHaveBeenCalled();
        expect(tx.reservation_table.createMany).not.toHaveBeenCalled();
    });

    it('rejects allocations whose seats do not equal the party size', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 2 },
        ])).rejects.toMatchObject({ code: 'INVALID_ALLOCATION' });
    });

    it('rejects a table not assigned to the reservation slot', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());
        tx.slot_table.findMany.mockResolvedValue([]);
        tx.table.count.mockResolvedValue(1);

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: 'other-table', seats_reserved: 3 },
        ])).rejects.toMatchObject({ code: 'INVALID_ALLOCATION' });
    });

    it('rejects a table that does not exist', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());
        tx.slot_table.findMany.mockResolvedValue([]);
        tx.table.count.mockResolvedValue(0);

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: 'missing-table', seats_reserved: 3 },
        ])).rejects.toMatchObject({ code: 'TABLE_NOT_FOUND' });
    });

    it('rejects insufficient free seats', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation());
        tx.slot_table.findMany
            .mockResolvedValueOnce([
                { table_id: TABLE_ID },
                { table_id: SECOND_TABLE_ID },
            ])
            .mockResolvedValueOnce([
                { table_id: TABLE_ID, table: { table_id: TABLE_ID, seats: 3 } },
                { table_id: SECOND_TABLE_ID, table: { table_id: SECOND_TABLE_ID, seats: 2 } },
            ]);
        tx.reservation_table.findMany.mockResolvedValue([
            { table_id: TABLE_ID, seats_reserved: 3 },
        ]);

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 2 },
            { table_id: SECOND_TABLE_ID, seats_reserved: 1 },
        ])).rejects.toMatchObject({ code: 'INSUFFICIENT_SEATS' });

        expect(tx.reservation_table.createMany).not.toHaveBeenCalled();
    });

    it('rejects modification after the slot starts', async () => {
        tx.reservation.findUnique.mockResolvedValue({
            ...reservation(),
            slot: { slot_id: SLOT_ID, date_time_start: new Date(Date.now() - HOUR) },
        });

        await expect(ReservationDAO.rearrangePeople(RESERVATION_ID, [
            { table_id: TABLE_ID, seats_reserved: 3 },
        ])).rejects.toMatchObject({ code: 'TOO_LATE' });
    });
});

describe('ReservationDAO.addPeople', () => {
    it('rejects a reservation that does not exist', async () => {
        tx.reservation.findUnique.mockResolvedValue(null);

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 4)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('rejects modification after the slot has started', async () => {
        tx.reservation.findUnique.mockResolvedValue({
            ...reservation({ people: 3 }),
            slot: { slot_id: SLOT_ID, date_time_start: new Date(Date.now() - HOUR) },
        });

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 4)).rejects.toMatchObject({ code: 'TOO_LATE' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('adds people using free seats on the party table', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3 }));
        tx.slot_table.findMany.mockResolvedValue([
            { table_id: TABLE_ID, table: { table_id: TABLE_ID, number: 'A', seats: 6 } },
        ]);
        tx.reservation_table.findMany.mockResolvedValue([]);
        tx.reservation_table.update.mockResolvedValue({ count: 1 });

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 4)).resolves.toEqual({ changed: true });

        expect(tx.reservation_table.update).toHaveBeenCalledWith({
            where: { id: 'row-a' },
            data: { seats_reserved: 4 },
        });
        expect(tx.reservation_table.deleteMany).not.toHaveBeenCalled(); // the party keeps its table
        expect(tx.reservation.update).toHaveBeenCalledWith({
            where: { reservation_id: RESERVATION_ID },
            data: { people: 4 },
        });
    });

    it('reassigns the whole party when its current tables cannot hold the extra people', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({
            people: 2,
            tables: [{ id: 'row-b', table_id: 'table-b', seats_reserved: 2 }],
        }));
        tx.slot_table.findMany.mockResolvedValue([
            { table_id: 'table-b', table: { table_id: 'table-b', number: 'B', seats: 2 } },
            { table_id: 'table-c', table: { table_id: 'table-c', number: 'C', seats: 6 } },
        ]);
        tx.reservation_table.findMany.mockResolvedValue([]);
        tx.reservation_table.deleteMany.mockResolvedValue({ count: 1 });
        tx.reservation_table.createMany.mockResolvedValue({ count: 1 });

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 5)).resolves.toEqual({ changed: true });

        expect(tx.reservation_table.deleteMany).toHaveBeenCalledWith({ where: { reservation_id: RESERVATION_ID } });
        // booking rules: the whole party of 5 fits on table C alone
        expect(tx.reservation_table.createMany).toHaveBeenCalledWith({
            data: [expect.objectContaining({ reservation_id: RESERVATION_ID, table_id: 'table-c', seats_reserved: 5 })],
        });
        expect(tx.reservation_table.update).not.toHaveBeenCalled();
        expect(tx.reservation.update).toHaveBeenCalledWith({
            where: { reservation_id: RESERVATION_ID },
            data: { people: 5 },
        });
    });

    it('returns changed false for the same party size', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3 }));

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 3)).resolves.toEqual({ changed: false });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('rejects a smaller party', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3 }));

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 2)).rejects.toMatchObject({ code: 'INVALID_PEOPLE' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('rejects an increase with insufficient free seats', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3 }));
        tx.slot_table.findMany.mockResolvedValue([
            { table_id: TABLE_ID, table: { table_id: TABLE_ID, number: 'A', seats: 3 } },
        ]);
        tx.reservation_table.findMany.mockResolvedValue([
            { table_id: TABLE_ID, seats_reserved: 3 },
        ]);

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 4)).rejects.toMatchObject({ code: 'INSUFFICIENT_SEATS' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });
});

describe('ReservationDAO.updateRequirements', () => {
    it('rejects a reservation that does not exist', async () => {
        tx.reservation.findUnique.mockResolvedValue(null);

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [
            { allergies: true, description: 'Peanuts' },
        ])).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('rejects modification after the slot has started', async () => {
        tx.reservation.findUnique.mockResolvedValue({
            ...reservation({ people: 3 }),
            slot: { slot_id: SLOT_ID, date_time_start: new Date(Date.now() - HOUR) },
        });

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [
            { allergies: true, description: 'Peanuts' },
        ])).rejects.toMatchObject({ code: 'TOO_LATE' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('replaces requirements and updates the allergy flag', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3, requirements: [] }));
        tx.reservation.update.mockResolvedValue({});

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [
            { allergies: true, description: 'Peanuts' },
        ])).resolves.toEqual({ changed: true });

        expect(tx.reservation.update).toHaveBeenCalledWith({
            where: { reservation_id: RESERVATION_ID },
            data: {
                has_allergies: true,
                reservation_requirement: {
                    deleteMany: {},
                    create: [expect.objectContaining({ allergies: true, description: 'Peanuts' })],
                },
            },
        });
    });

    it('clears requirements and removes the allergy flag', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({
            people: 3,
            requirements: [{ allergies: true, description: 'Gluten' }],
        }));

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [])).resolves.toEqual({ changed: true });
        expect(tx.reservation.update).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ has_allergies: false }),
        }));
    });

    it('returns changed false when requirements are identical regardless of order', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({
            people: 3,
            requirements: [
                { allergies: true, description: 'Nuts' },
                { allergies: false, description: 'Vegan' },
            ],
        }));

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [
            { allergies: false, description: 'Vegan' },
            { allergies: true, description: 'Nuts' },
        ])).resolves.toEqual({ changed: false });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });

    it('rejects more requirements than people', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 1 }));

        await expect(ReservationDAO.updateRequirements(RESERVATION_ID, [
            { allergies: true, description: 'Nuts' },
            { allergies: false, description: 'Vegan' },
        ])).rejects.toMatchObject({ code: 'INVALID_REQUIREMENTS' });
        expect(tx.reservation.update).not.toHaveBeenCalled();
    });
});

describe('Concurrent modifications (serializable transaction)', () => {
    const conflict = () => Object.assign(new Error('serialization failure'), { code: 'P2034' });

    it('retries the transaction after a serialization conflict', async () => {
        tx.reservation.findUnique.mockResolvedValue(reservation({ people: 3 }));
        prismaMock.$transaction
            .mockRejectedValueOnce(conflict())
            .mockImplementation(async (callback) => callback(tx));

        await expect(ReservationDAO.addPeople(RESERVATION_ID, 3)).resolves.toEqual({ changed: false });
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
        expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    });

    it.each([
        ['rearrangePeople', [{ table_id: TABLE_ID, seats_reserved: 3 }]],
        ['addPeople', 4],
        ['updateRequirements', []],
    ])('%s responds CONCURRENT_UPDATE when the conflict persists', async (method, arg) => {
        prismaMock.$transaction.mockRejectedValue(conflict());

        await expect(ReservationDAO[method](RESERVATION_ID, arg)).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
    });
});
