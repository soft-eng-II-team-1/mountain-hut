// MH-20: isolate the DAO from PostgreSQL, keeping the real transaction helper.
import { jest } from '@jest/globals';

const tx = { hike: { findFirst: jest.fn(), create: jest.fn() } };
const prismaMock = { $transaction: jest.fn(), popular_hike: { findMany: jest.fn() } };
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: HikeDAO } = await import('../../dao/HikeDAO.js');
const dao = new HikeDAO();
const HIKER_ID = 'hiker-1';
const START = new Date(Date.now() + 24 * 60 * 60 * 1000);
const END = new Date(START.getTime() + 4 * 60 * 60 * 1000);
const WAYPOINTS = ['Lake', 'Mountain pass'];
const create = () => dao.createHike(HIKER_ID, 'Summit', 'Follow trail 10', WAYPOINTS,
    START.toISOString(), END.toISOString());

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.hike.findFirst.mockResolvedValue(null);
});

describe('HikeDAO.createHike', () => {
    it('saves the supplied hike details for the hiker and returns the created hike', async () => {
        const saved = { hike_id: 'hike-1', destination: 'Summit' };
        tx.hike.create.mockResolvedValue(saved);

        await expect(create()).resolves.toEqual(saved);

        expect(tx.hike.create).toHaveBeenCalledWith({
            data: {
                hike_id: expect.any(String),
                hiker_id: HIKER_ID,
                destination: 'Summit',
                route: 'Follow trail 10',
                waypoints: WAYPOINTS,
                date_time_start: START,
                date_time_end: END,
                completed: false,
            },
        });
        expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    });

    it('checks overlap only for the same hiker, using boundaries that allow adjacent hikes', async () => {
        await create();

        expect(tx.hike.findFirst).toHaveBeenCalledWith({
            where: {
                hiker_id: HIKER_ID,
                date_time_start: { lt: END },
                date_time_end: { gt: START },
            },
            select: { hike_id: true },
        });
    });

    it('rejects an overlapping hike without creating another record', async () => {
        tx.hike.findFirst.mockResolvedValue({ hike_id: 'existing-hike' });

        await expect(create()).rejects.toMatchObject({ code: 'HIKE_OVERLAP' });

        expect(tx.hike.create).not.toHaveBeenCalled();
    });
});

describe('HikeDAO.getPopularHikes', () => {
    it('returns the popular hikes ordered by destination', async () => {
        const rows = [{ popular_hike_id: 'p1', destination: 'Monviso', route: 'r', waypoints: [] }];
        prismaMock.popular_hike.findMany.mockResolvedValue(rows);

        await expect(dao.getPopularHikes()).resolves.toEqual(rows);
        expect(prismaMock.popular_hike.findMany).toHaveBeenCalledWith({ orderBy: { destination: 'asc' } });
    });
});
