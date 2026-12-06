import { jest } from '@jest/globals';

// Transaction client mock: the same object is used as "tx" inside $transaction
const tx = {
    slot: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
};

const prismaMock = {
    slot: { findMany: jest.fn(), findUnique: jest.fn(), groupBy: jest.fn() },
    $transaction: jest.fn(),
};

// Prisma mock
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: SlotDAO } = await import('../../dao/SlotDAO.js');
const slotDao = new SlotDAO();

const SLOT_ID = 'slot-1';
const FUTURE_START = new Date('2030-07-01T12:00:00Z');
const FUTURE_END = new Date('2030-07-01T13:00:00Z');
const PAST_START = new Date('2020-07-01T12:00:00Z');
const PAST_END = new Date('2020-07-01T13:00:00Z');

// Slot as stored in the DB (without the tables)
const dbSlot = ({ menu = null, start = FUTURE_START, end = FUTURE_END } = {}) => ({
    slot_id: SLOT_ID,
    date_time_start: start,
    date_time_end: end,
    menu,
});

// Slot as returned by prisma with include: { slot_table: { include: { table: true } } }
const dbSlotWithTables = (options) => ({
    ...dbSlot(options),
    slot_table: [{ table: { table_id: 'id-T1', number: 'T1', seats: 4 } }],
});

const serializationFailure = () => Object.assign(new Error('write conflict'), { code: 'P2034' });

beforeEach(() => {
    jest.resetAllMocks();
    // By default the transaction just runs the callback with the tx mock
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
});

afterEach(() => {
    jest.useRealTimers();
});

describe('SlotDAO.setMenu', () => {
    it('saves the normalized menu of a future slot and returns the slot with the parsed menu', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot());
        tx.slot.update.mockResolvedValue(dbSlotWithTables({ menu: '**Soup**\n- Bread' }));

        const result = await slotDao.setMenu(SLOT_ID, '**Soup**   \r\n- Bread\t\r\n\r\n');

        expect(tx.slot.findUnique).toHaveBeenCalledWith({ where: { slot_id: SLOT_ID } });
        expect(tx.slot.update).toHaveBeenCalledWith({
            where: { slot_id: SLOT_ID },
            data: { menu: '**Soup**\n- Bread' },
            include: { slot_table: { include: { table: true } } },
        });
        expect(result).toEqual({
            slot_id: SLOT_ID,
            date_time_start: FUTURE_START,
            date_time_end: FUTURE_END,
            tables: [{ table_id: 'id-T1', number: 'T1', seats: 4 }],
            total_seats: 4,
            menu: '**Soup**\n- Bread',
            menu_blocks: [
                { type: 'paragraph', content: [{ type: 'bold', content: [{ type: 'text', text: 'Soup' }] }] },
                { type: 'list', items: [{ content: [{ type: 'text', text: 'Bread' }], children: [] }] },
            ],
        });
    });

    it('replaces the menu a slot already has', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: 'Old menu' }));
        tx.slot.update.mockResolvedValue(dbSlotWithTables({ menu: 'New menu' }));

        const result = await slotDao.setMenu(SLOT_ID, 'New menu');

        expect(tx.slot.update.mock.calls[0][0].data).toEqual({ menu: 'New menu' });
        expect(result.menu).toBe('New menu');
    });

    it('changes only the given slot when the same menu is used by other slots', async () => {
        // reuse of a previous menu: the text is copied and changed for this slot only
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: 'Soup' }));
        tx.slot.update.mockResolvedValue(dbSlotWithTables({ menu: 'Soup and bread' }));

        await slotDao.setMenu(SLOT_ID, 'Soup and bread');

        expect(tx.slot.update).toHaveBeenCalledTimes(1);
        expect(tx.slot.update.mock.calls[0][0].where).toEqual({ slot_id: SLOT_ID });
        expect(tx.slot.updateMany).not.toHaveBeenCalled();
    });

    it('throws SLOT_NOT_FOUND if the slot does not exist', async () => {
        tx.slot.findUnique.mockResolvedValue(null);

        await expect(slotDao.setMenu(SLOT_ID, 'Soup')).rejects.toMatchObject({ code: 'SLOT_NOT_FOUND' });
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('throws SLOT_STARTED if the slot is in the past', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: 'Soup', start: PAST_START, end: PAST_END }));

        await expect(slotDao.setMenu(SLOT_ID, 'Salad')).rejects.toMatchObject({ code: 'SLOT_STARTED' });
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('throws SLOT_STARTED if the slot starts exactly now', async () => {
        const now = new Date('2030-07-01T12:00:00Z');
        jest.useFakeTimers({ now, doNotFake: ['nextTick', 'queueMicrotask'] });
        tx.slot.findUnique.mockResolvedValue(dbSlot({ start: now }));

        await expect(slotDao.setMenu(SLOT_ID, 'Salad')).rejects.toMatchObject({ code: 'SLOT_STARTED' });
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('lets the menu change until the slot starts', async () => {
        jest.useFakeTimers({ now: new Date('2030-07-01T11:59:59Z'), doNotFake: ['nextTick', 'queueMicrotask'] });
        tx.slot.findUnique.mockResolvedValue(dbSlot());
        tx.slot.update.mockResolvedValue(dbSlotWithTables({ menu: 'Salad' }));

        await slotDao.setMenu(SLOT_ID, 'Salad');

        expect(tx.slot.update).toHaveBeenCalled();
    });

    it('runs in a serializable transaction', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot());
        tx.slot.update.mockResolvedValue(dbSlotWithTables({ menu: 'Salad' }));

        await slotDao.setMenu(SLOT_ID, 'Salad');

        expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    });

    it('throws CONCURRENT_UPDATE after too many collisions', async () => {
        prismaMock.$transaction.mockRejectedValue(serializationFailure());

        await expect(slotDao.setMenu(SLOT_ID, 'Salad')).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
    });
});

describe('SlotDAO.deleteMenu', () => {
    it('removes the menu of a future slot', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: 'Soup' }));

        await slotDao.deleteMenu(SLOT_ID);

        expect(tx.slot.update).toHaveBeenCalledWith({ where: { slot_id: SLOT_ID }, data: { menu: null } });
    });

    it('does nothing if the slot has no menu', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: null }));

        await expect(slotDao.deleteMenu(SLOT_ID)).resolves.toBeUndefined();
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('throws SLOT_NOT_FOUND if the slot does not exist', async () => {
        tx.slot.findUnique.mockResolvedValue(null);

        await expect(slotDao.deleteMenu(SLOT_ID)).rejects.toMatchObject({ code: 'SLOT_NOT_FOUND' });
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('throws SLOT_STARTED and keeps the menu of a past slot', async () => {
        tx.slot.findUnique.mockResolvedValue(dbSlot({ menu: 'Soup', start: PAST_START, end: PAST_END }));

        await expect(slotDao.deleteMenu(SLOT_ID)).rejects.toMatchObject({ code: 'SLOT_STARTED' });
        expect(tx.slot.update).not.toHaveBeenCalled();
    });

    it('throws CONCURRENT_UPDATE after too many collisions', async () => {
        prismaMock.$transaction.mockRejectedValue(serializationFailure());

        await expect(slotDao.deleteMenu(SLOT_ID)).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
    });
});

describe('SlotDAO.getPreviousMenus', () => {
    const LAST_USED = new Date('2030-06-30T12:00:00Z');

    it('returns the distinct menus already used, most recent first, with at most 20 results', async () => {
        prismaMock.slot.groupBy.mockResolvedValue([
            { menu: '**Soup**', _count: { _all: 3 }, _max: { date_time_start: LAST_USED } },
        ]);

        const menus = await slotDao.getPreviousMenus();

        expect(prismaMock.slot.groupBy).toHaveBeenCalledWith({
            by: ['menu'],
            where: { menu: { not: null } },
            _count: { _all: true },
            _max: { date_time_start: true },
            orderBy: { _max: { date_time_start: 'desc' } },
            take: 20,
        });
        expect(menus).toEqual([{
            menu: '**Soup**',
            menu_blocks: [{ type: 'paragraph', content: [{ type: 'bold', content: [{ type: 'text', text: 'Soup' }] }] }],
            last_used_at: LAST_USED,
            used_in_slots: 3,
        }]);
    });

    it('filters the menus by text, ignoring the case', async () => {
        prismaMock.slot.groupBy.mockResolvedValue([]);

        await slotDao.getPreviousMenus({ search: 'soup' });

        expect(prismaMock.slot.groupBy.mock.calls[0][0].where)
            .toEqual({ menu: { not: null, contains: 'soup', mode: 'insensitive' } });
    });

    it('uses the given limit', async () => {
        prismaMock.slot.groupBy.mockResolvedValue([]);

        await slotDao.getPreviousMenus({ limit: 5 });

        expect(prismaMock.slot.groupBy.mock.calls[0][0].take).toBe(5);
    });

    it('returns an empty list if no menu has been defined yet', async () => {
        prismaMock.slot.groupBy.mockResolvedValue([]);

        await expect(slotDao.getPreviousMenus()).resolves.toEqual([]);
    });
});

// The menu is returned together with the slot by the other queries too
describe('SlotDAO - menu in the slots returned', () => {
    it('getSlotById returns the menu and its parsed blocks', async () => {
        prismaMock.slot.findUnique.mockResolvedValue(dbSlotWithTables({ menu: '- Soup' }));

        const slot = await slotDao.getSlotById(SLOT_ID);

        expect(slot.menu).toBe('- Soup');
        expect(slot.menu_blocks).toEqual([
            { type: 'list', items: [{ content: [{ type: 'text', text: 'Soup' }], children: [] }] },
        ]);
    });

    it('returns menu null and no blocks for a slot without a menu', async () => {
        prismaMock.slot.findMany.mockResolvedValue([dbSlotWithTables({ menu: null })]);

        const [slot] = await slotDao.getSlots();

        expect(slot.menu).toBeNull();
        expect(slot.menu_blocks).toEqual([]);
    });

    it('getAvailableSlots shows the menu to the hikers', async () => {
        prismaMock.slot.findMany.mockResolvedValue([{
            ...dbSlotWithTables({ menu: '_Soup_' }),
            reservation: [],
        }]);

        const [slot] = await slotDao.getAvailableSlots({ partySize: 2 });

        expect(slot).toEqual({
            slot_id: SLOT_ID,
            date_time_start: FUTURE_START,
            date_time_end: FUTURE_END,
            free_seats: 4,
            menu: '_Soup_',
            menu_blocks: [{ type: 'paragraph', content: [{ type: 'italic', content: [{ type: 'text', text: 'Soup' }] }] }],
        });
    });
});