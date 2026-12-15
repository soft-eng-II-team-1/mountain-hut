// MH-25: the warden accesses route, party and emergency information of overdue hikes.
// The DAO is isolated from PostgreSQL by mocking the prisma client.
import { jest } from '@jest/globals';

const prismaMock = {
    hike: { findMany: jest.fn() },
};
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: HikeDAO } = await import('../../dao/HikeDAO.js');
const dao = new HikeDAO();
const HOUR = 60 * 60 * 1000;

const hiker = {
    user_id: 'hiker-1',
    name: 'Mario',
    surname: 'Rossi',
    email: 'mario.rossi@test.it',
    phone: '+39 3331234567',
    emergency_contact: '+39 3339876543',
    notes: 'Asthmatic, carries an inhaler',
};

const people = [
    { name: 'Giulia', surname: 'Bianchi', phone: '+39 3471112222' },
    { name: 'Paolo', surname: 'Verdi', phone: null },
];

// row as returned by prisma (with extra columns that must not reach the client)
const hikeRow = (overrides = {}) => ({
    hike_id: 'hike-1',
    destination: 'Rifugio Quintino Sella',
    route: 'via the Chiaretto lake',
    waypoints: ['Viso Mozzo', 'Lago Fiorenza'],
    date_time_start: new Date(Date.now() - 6 * HOUR),
    date_time_end: new Date(Date.now() - HOUR),
    completed: false,
    party_size: 3,
    hiker_id: 'hiker-1',
    hiker,
    people,
    ...overrides,
});

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.hike.findMany.mockResolvedValue([]);
});

describe('HikeDAO.getOverdueHikes', () => {
    it('queries hikes not completed, already started and whose expected return time has passed', async () => {
        const before = new Date();
        await dao.getOverdueHikes();
        const after = new Date();

        const { where } = prismaMock.hike.findMany.mock.calls[0][0];
        expect(where.completed).toBe(false);
        const now = where.date_time_start.lte;
        expect(now.getTime()).toBeGreaterThanOrEqual(before.getTime());
        expect(now.getTime()).toBeLessThanOrEqual(after.getTime());
        // same reference time for both conditions, strict on the return time
        expect(where.date_time_end).toEqual({ lt: now });
    });

    it('includes hiker emergency data and party members, ordered by expected return time', async () => {
        await dao.getOverdueHikes();

        expect(prismaMock.hike.findMany).toHaveBeenCalledWith(expect.objectContaining({
            include: {
                hiker: {
                    select: {
                        user_id: true, name: true, surname: true, email: true,
                        phone: true, emergency_contact: true, notes: true,
                    },
                },
                people: { select: { name: true, surname: true, phone: true } },
            },
            orderBy: [{ date_time_end: 'asc' }, { date_time_start: 'asc' }],
        }));
    });

    it('maps each row to route, party and emergency information, dropping internal columns', async () => {
        const row = hikeRow();
        const solo = hikeRow({ hike_id: 'hike-2', party_size: 1, people: [] });
        prismaMock.hike.findMany.mockResolvedValue([row, solo]);

        const result = await dao.getOverdueHikes();

        expect(result).toEqual([
            {
                hike_id: 'hike-1',
                destination: row.destination,
                route: row.route,
                waypoints: row.waypoints,
                date_time_start: row.date_time_start,
                date_time_end: row.date_time_end,
                hiker,
                party_size: 3,
                people,
            },
            expect.objectContaining({ hike_id: 'hike-2', party_size: 1, people: [] }),
        ]);
        expect(result[0]).not.toHaveProperty('completed');
        expect(result[0]).not.toHaveProperty('hiker_id');
    });

    it('returns an empty array when no hike is overdue', async () => {
        await expect(dao.getOverdueHikes()).resolves.toEqual([]);
    });

    it('propagates database errors', async () => {
        prismaMock.hike.findMany.mockRejectedValue(new Error('db down'));

        await expect(dao.getOverdueHikes()).rejects.toThrow('db down');
    });
});
