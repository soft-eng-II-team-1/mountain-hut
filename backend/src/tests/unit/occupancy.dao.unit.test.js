import { jest } from '@jest/globals';

const prismaMock = {
    slot: { findMany: jest.fn(), findUnique: jest.fn() },
};

jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: SlotDAO, SlotError } = await import('../../dao/SlotDAO.js');
const slotDao = new SlotDAO();

const start = new Date('2030-07-01T12:00:00Z');
const end = new Date('2030-07-01T14:00:00Z');

// Slot as returned by prisma: two tables (4 + 6 seats) and two reservations (3 + 2 seats)
const row = (overrides = {}) => ({
    slot_id: 'slot-1',
    date_time_start: start,
    date_time_end: end,
    slot_table: [{ table: { seats: 4 } }, { table: { seats: 6 } }],
    reservation: [
        { reservation_table: [{ seats_reserved: 1 }, { seats_reserved: 2 }] },
        { reservation_table: [{ seats_reserved: 2 }] },
    ],
    ...overrides,
});

const expected = {
    slot_id: 'slot-1', date_time_start: start, date_time_end: end,
    total_seats: 10, booked_seats: 5, remaining_seats: 5,
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('SlotDAO.getSlotsOccupancy', () => {
    it('returns booked and remaining seats of the slots overlapping [from, to)', async () => {
        prismaMock.slot.findMany.mockResolvedValue([row()]);
        const from = new Date('2030-07-01T00:00:00Z');
        const to = new Date('2030-07-02T00:00:00Z');

        const result = await slotDao.getSlotsOccupancy(from, to);

        expect(prismaMock.slot.findMany.mock.calls[0][0]).toMatchObject({
            where: { date_time_end: { gt: from }, date_time_start: { lt: to } },
            orderBy: { date_time_start: 'asc' },
        });
        expect(result).toEqual([expected]);
    });

    it('does not filter when from and to are missing', async () => {
        prismaMock.slot.findMany.mockResolvedValue([]);

        expect(await slotDao.getSlotsOccupancy()).toEqual([]);
        expect(prismaMock.slot.findMany.mock.calls[0][0].where).toEqual({});
    });
});

describe('SlotDAO.getSlotOccupancy', () => {
    it('returns the occupancy of the slot', async () => {
        prismaMock.slot.findUnique.mockResolvedValue(row());

        expect(await slotDao.getSlotOccupancy('slot-1')).toEqual(expected);
        expect(prismaMock.slot.findUnique.mock.calls[0][0].where).toEqual({ slot_id: 'slot-1' });
    });

    it('counts all the seats as remaining when there are no reservations', async () => {
        prismaMock.slot.findUnique.mockResolvedValue(row({ reservation: [] }));

        expect(await slotDao.getSlotOccupancy('slot-1')).toMatchObject({
            total_seats: 10, booked_seats: 0, remaining_seats: 10,
        });
    });

    it('throws SLOT_NOT_FOUND when the slot does not exist', async () => {
        prismaMock.slot.findUnique.mockResolvedValue(null);

        await expect(slotDao.getSlotOccupancy('slot-1')).rejects.toMatchObject({
            constructor: SlotError, code: 'SLOT_NOT_FOUND',
        });
    });
});
