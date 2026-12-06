import { jest } from '@jest/globals';

// Transaction client mock: the same object is passed as "tx" to the $transaction callback
const tx = {
    reservation: { findFirst: jest.fn(), delete: jest.fn() },
    reservation_table: { deleteMany: jest.fn() },
};

const prismaMock = { $transaction: jest.fn() };

jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: ReservationDAO, ReservationError } = await import('../../dao/ReservationDAO.js');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = new Date('2026-12-01T12:00:00.000Z');
const RES_ID = 'res-1';
const USER_ID = 'user-1';

// Reservation of the hiker, in a slot that starts after `startsIn` milliseconds (negative: already started)
const setup = (startsIn = 72 * HOUR) => {
    tx.reservation.findFirst.mockResolvedValue({
        reservation_id: RES_ID,
        user_id: USER_ID,
        slot: { date_time_start: new Date(NOW.getTime() + startsIn) },
    });
};

const cancel = () => ReservationDAO.deleteReservation(RES_ID, USER_ID);

const expectNothingDeleted = () => {
    expect(tx.reservation_table.deleteMany).not.toHaveBeenCalled();
    expect(tx.reservation.delete).not.toHaveBeenCalled();
};

beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Date, 'now').mockReturnValue(NOW.getTime());
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
});

afterEach(() => {
    jest.restoreAllMocks();
});

describe('ReservationDAO.deleteReservation - checks on the reservation', () => {
    it('looks for the reservation by id and owner, with its slot', async () => {
        setup();

        await cancel();

        expect(tx.reservation.findFirst).toHaveBeenCalledWith({
            where: { reservation_id: RES_ID, user_id: USER_ID },
            include: { slot: true },
        });
    });

    it('throws NOT_FOUND if the reservation does not exist or is not one of the hiker', async () => {
        tx.reservation.findFirst.mockResolvedValue(null);

        const error = await cancel().catch((e) => e);

        expect(error).toBeInstanceOf(ReservationError);
        expect(error).toMatchObject({ code: 'NOT_FOUND', message: 'Reservation not found' });
        expectNothingDeleted();
    });

    it.each([
        ['starts exactly now', 0],
        ['started 1 minute ago', -MINUTE],
        ['was 3 days ago', -72 * HOUR],
    ])('throws TOO_LATE if the slot %s', async (_, startsIn) => {
        setup(startsIn);

        const error = await cancel().catch((e) => e);

        expect(error).toBeInstanceOf(ReservationError);
        expect(error).toMatchObject({
            code: 'TOO_LATE',
            message: 'Cannot delete a reservation already started or in the past',
        });
        expectNothingDeleted();
    });

    // No time constraints
    it.each([
        ['3 days', 72 * HOUR],
        ['47 hours', 47 * HOUR],
        ['1 hour', HOUR],
        ['1 millisecond', 1],
    ])('deletes the reservation if the slot starts in %s', async (_, startsIn) => {
        setup(startsIn);

        await cancel();

        expect(tx.reservation.delete).toHaveBeenCalledTimes(1);
    });
});

describe('ReservationDAO.deleteReservation - deletion', () => {
    it('deletes the table assignments and the reservation in one transaction', async () => {
        setup();

        await expect(cancel()).resolves.toBeUndefined();

        expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.reservation_table.deleteMany).toHaveBeenCalledTimes(1);
        expect(tx.reservation_table.deleteMany).toHaveBeenCalledWith({ where: { reservation_id: RES_ID } });
        expect(tx.reservation.delete).toHaveBeenCalledTimes(1);
        expect(tx.reservation.delete).toHaveBeenCalledWith({ where: { reservation_id: RES_ID } });
    });

    it('deletes the table assignments before the reservation (foreign key)', async () => {
        setup();

        await cancel();

        const [tablesOrder] = tx.reservation_table.deleteMany.mock.invocationCallOrder;
        const [reservationOrder] = tx.reservation.delete.mock.invocationCallOrder;
        expect(tablesOrder).toBeLessThan(reservationOrder);
    });

    it('propagates the error and does not delete the reservation if the tables cannot be released', async () => {
        setup();
        tx.reservation_table.deleteMany.mockRejectedValue(new Error('DB down'));

        await expect(cancel()).rejects.toThrow('DB down');
        expect(tx.reservation.delete).not.toHaveBeenCalled();
    });

    it('propagates the error if the reservation cannot be deleted', async () => {
        setup();
        tx.reservation.delete.mockRejectedValue(new Error('DB down'));

        await expect(cancel()).rejects.toThrow('DB down');
    });

    it('propagates the error if the transaction cannot start', async () => {
        prismaMock.$transaction.mockRejectedValue(new Error('DB down'));

        await expect(cancel()).rejects.toThrow('DB down');
        expectNothingDeleted();
    });
});
