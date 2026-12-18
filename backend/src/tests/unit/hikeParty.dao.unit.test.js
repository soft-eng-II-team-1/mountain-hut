import { jest } from '@jest/globals';

const tx = {
    hike: { findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn(), findUnique: jest.fn() },
    hike_people: { deleteMany: jest.fn(), createMany: jest.fn() },
};
const prismaMock = { $transaction: jest.fn() };
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: HikeDAO, HikeError } = await import('../../dao/HikeDAO.js');
const dao = new HikeDAO();

const HOUR = 60 * 60 * 1000;
const HIKER_ID = 'hiker-1';
const HIKE_ID = 'hike-1';
const START = new Date(Date.now() + 24 * HOUR);
const END = new Date(START.getTime() + 4 * HOUR);
const PEOPLE_INCLUDE = { people: { select: { name: true, surname: true, phone: true } } };

const giulia = { name: 'Giulia', surname: 'Bianchi', phone: '+39 3331112222' };
const luca = { name: 'Luca', surname: 'Verdi', phone: null };

const create = (party) => dao.createHike(HIKER_ID, 'Summit', 'Follow trail 10', ['Lake'],
    START.toISOString(), END.toISOString(), party);
const update = (party) => dao.updateParty(HIKE_ID, HIKER_ID, party);

// row as returned by prisma for a hike of the hiker, planned for tomorrow
const hikeRow = (overrides = {}) => ({
    hike_id: HIKE_ID,
    destination: 'Rifugio Quintino Sella',
    route: 'via the Chiaretto lake',
    waypoints: ['Viso Mozzo'],
    date_time_start: START,
    date_time_end: END,
    completed: false,
    hiker_id: HIKER_ID,
    party_size: 3,
    people: [giulia],
    ...overrides,
});

const serializationConflict = () => Object.assign(new Error('conflict'), { code: 'P2034' });

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.hike.findFirst.mockResolvedValue(null);
    tx.hike.create.mockImplementation(async ({ data }) => ({ ...data, people: data.people.create }));
    tx.hike.updateMany.mockResolvedValue({ count: 1 });
    tx.hike_people.deleteMany.mockResolvedValue({ count: 1 });
    tx.hike_people.createMany.mockResolvedValue({ count: 1 });
});

describe('HikeDAO.createHike - MH-23 party information', () => {
    it('does not set party_size when it is omitted, so the schema default (1) applies', async () => {
        await create();

        const { data, include } = tx.hike.create.mock.calls[0][0];
        expect(data).not.toHaveProperty('party_size');
        expect(data.people).toEqual({ create: [] });
        expect(include).toEqual(PEOPLE_INCLUDE);
    });

    it('saves the party size without any companion detail', async () => {
        await create({ partySize: 4 });

        const { data } = tx.hike.create.mock.calls[0][0];
        expect(data.party_size).toBe(4);
        expect(data.people).toEqual({ create: [] });
    });

    it('saves partial companion details (fewer than party_size - 1) with generated ids', async () => {
        await create({ partySize: 4, people: [giulia, { name: 'Luca', surname: 'Verdi' }] });

        const { data } = tx.hike.create.mock.calls[0][0];
        expect(data.party_size).toBe(4);
        expect(data.people.create).toEqual([
            { id: expect.any(String), ...giulia },
            { id: expect.any(String), name: 'Luca', surname: 'Verdi', phone: null },
        ]);
        expect(data.people.create[0].id).not.toBe(data.people.create[1].id);
    });

    it('accepts details for every companion (party_size - 1 people)', async () => {
        await expect(create({ partySize: 3, people: [giulia, luca] })).resolves.toMatchObject({ party_size: 3 });
    });

    it('returns the created hike including its companions', async () => {
        const result = await create({ partySize: 2, people: [giulia] });

        expect(result.people).toEqual([{ id: expect.any(String), ...giulia }]);
    });

    it('rejects more companions than party_size - 1 without saving', async () => {
        const error = await create({ partySize: 2, people: [giulia, luca] }).catch((e) => e);

        expect(error).toBeInstanceOf(HikeError);
        expect(error.code).toBe('INVALID_PARTY');
        expect(tx.hike.create).not.toHaveBeenCalled();
    });

    it('rejects companions for a solo hike (party_size 1)', async () => {
        await expect(create({ partySize: 1, people: [giulia] })).rejects.toMatchObject({ code: 'INVALID_PARTY' });
        expect(tx.hike.create).not.toHaveBeenCalled();
    });

    it('requires party_size when companion details are provided', async () => {
        await expect(create({ people: [giulia] })).rejects.toMatchObject({
            code: 'INVALID_PARTY', message: 'party_size is required when companion details are provided',
        });
        expect(tx.hike.findFirst).not.toHaveBeenCalled();
        expect(tx.hike.create).not.toHaveBeenCalled();
    });

    it('rejects a hike whose departure time has already passed', async () => {
        const past = new Date(Date.now() - HOUR);

        await expect(dao.createHike(HIKER_ID, 'Summit', 'r', [], past.toISOString(), END.toISOString(), {}))
            .rejects.toMatchObject({ code: 'HIKE_STARTED' });
        expect(tx.hike.create).not.toHaveBeenCalled();
    });
});

describe('HikeDAO.updateParty', () => {
    beforeEach(() => {
        tx.hike.findFirst.mockResolvedValue(hikeRow());
        tx.hike.findUnique.mockResolvedValue(hikeRow());
    });

    it('looks up only a hike of the hiker, with its companions, in a serializable transaction', async () => {
        await update({ partySize: 3 });

        expect(prismaMock.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
        expect(tx.hike.findFirst).toHaveBeenCalledWith({
            where: { hike_id: HIKE_ID, hiker_id: HIKER_ID },
            include: PEOPLE_INCLUDE,
        });
    });

    it('updates party_size only for an own, uncompleted hike that has not started yet', async () => {
        const before = new Date();
        await update({ partySize: 5 });
        const after = new Date();

        const { where, data } = tx.hike.updateMany.mock.calls[0][0];
        expect(where).toMatchObject({ hike_id: HIKE_ID, hiker_id: HIKER_ID, completed: false });
        expect(where.date_time_start.gt.getTime()).toBeGreaterThanOrEqual(before.getTime());
        expect(where.date_time_start.gt.getTime()).toBeLessThanOrEqual(after.getTime());
        expect(data).toEqual({ party_size: 5 });
    });

    it('keeps the known companions when only party_size is supplied', async () => {
        await update({ partySize: 5 });

        expect(tx.hike_people.deleteMany).not.toHaveBeenCalled();
        expect(tx.hike_people.createMany).not.toHaveBeenCalled();
    });

    it('keeps the stored party_size when only people are supplied', async () => {
        await update({ people: [giulia, luca] });

        expect(tx.hike.updateMany.mock.calls[0][0].data).toEqual({ party_size: 3 });
    });

    it('replaces all the known companions with the supplied list', async () => {
        await update({ partySize: 4, people: [luca, { name: 'Anna', surname: 'Neri' }] });

        expect(tx.hike_people.deleteMany).toHaveBeenCalledWith({ where: { hike_id: HIKE_ID } });
        expect(tx.hike_people.createMany).toHaveBeenCalledWith({
            data: [
                { id: expect.any(String), ...luca, hike_id: HIKE_ID },
                { id: expect.any(String), name: 'Anna', surname: 'Neri', phone: null, hike_id: HIKE_ID },
            ],
        });
    });

    it('removes all the companions when an empty list is supplied', async () => {
        await update({ people: [] });

        expect(tx.hike_people.deleteMany).toHaveBeenCalledWith({ where: { hike_id: HIKE_ID } });
        expect(tx.hike_people.createMany).not.toHaveBeenCalled();
    });

    it('returns the updated hike in the hiker response shape', async () => {
        const updated = hikeRow({ party_size: 4, people: [giulia, luca] });
        tx.hike.findUnique.mockResolvedValue(updated);

        const result = await update({ partySize: 4, people: [giulia, luca] });

        expect(tx.hike.findUnique).toHaveBeenCalledWith({ where: { hike_id: HIKE_ID }, include: PEOPLE_INCLUDE });
        expect(result).toEqual({
            hike_id: HIKE_ID,
            destination: updated.destination,
            route: updated.route,
            waypoints: updated.waypoints,
            date_time_start: START,
            date_time_end: END,
            completed: false,
            started: false,
            party_size: 4,
            people: [giulia, luca],
        });
        expect(result).not.toHaveProperty('hiker_id');
    });

    it('throws NOT_FOUND when the hike does not exist or belongs to another hiker', async () => {
        tx.hike.findFirst.mockResolvedValue(null);

        const error = await update({ partySize: 2 }).catch((e) => e);

        expect(error).toBeInstanceOf(HikeError);
        expect(error).toMatchObject({ code: 'NOT_FOUND', message: 'Hike not found' });
        expect(tx.hike.updateMany).not.toHaveBeenCalled();
    });

    it('throws ALREADY_COMPLETED for a completed (or cancelled) hike', async () => {
        tx.hike.findFirst.mockResolvedValue(hikeRow({ completed: true }));

        await expect(update({ partySize: 2 })).rejects.toMatchObject({ code: 'ALREADY_COMPLETED' });
        expect(tx.hike.updateMany).not.toHaveBeenCalled();
    });

    it.each([
        ['already started', -HOUR],
        ['starting right now', 0],
    ])('throws HIKE_STARTED when the hike is %s', async (_, offset) => {
        tx.hike.findFirst.mockResolvedValue(hikeRow({ date_time_start: new Date(Date.now() + offset) }));

        await expect(update({ partySize: 2 })).rejects.toMatchObject({ code: 'HIKE_STARTED' });
        expect(tx.hike.updateMany).not.toHaveBeenCalled();
        expect(tx.hike_people.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects more companions than party_size - 1', async () => {
        await expect(update({ partySize: 2, people: [giulia, luca] })).rejects.toMatchObject({ code: 'INVALID_PARTY' });
        expect(tx.hike.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a new party_size too small for the companions already stored', async () => {
        tx.hike.findFirst.mockResolvedValue(hikeRow({ party_size: 3, people: [giulia, luca] }));

        await expect(update({ partySize: 2 })).rejects.toMatchObject({ code: 'INVALID_PARTY' });
        expect(tx.hike.updateMany).not.toHaveBeenCalled();
    });

    it('rejects new companions exceeding the stored party_size', async () => {
        tx.hike.findFirst.mockResolvedValue(hikeRow({ party_size: 1, people: [] }));

        await expect(update({ people: [giulia] })).rejects.toMatchObject({ code: 'INVALID_PARTY' });
    });

    it('accepts a smaller party_size together with a shorter companion list', async () => {
        tx.hike.findFirst.mockResolvedValue(hikeRow({ party_size: 3, people: [giulia, luca] }));

        await expect(update({ partySize: 1, people: [] })).resolves.toBeDefined();
        expect(tx.hike.updateMany.mock.calls[0][0].data).toEqual({ party_size: 1 });
    });

    it('throws CONCURRENT_UPDATE and does not touch companions if the hike changed meanwhile', async () => {
        tx.hike.updateMany.mockResolvedValue({ count: 0 });

        await expect(update({ people: [luca] })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
        expect(tx.hike_people.deleteMany).not.toHaveBeenCalled();
        expect(tx.hike_people.createMany).not.toHaveBeenCalled();
    });

    it('retries on serialization conflicts and succeeds when one attempt goes through', async () => {
        prismaMock.$transaction
            .mockRejectedValueOnce(serializationConflict())
            .mockImplementationOnce(async (callback) => callback(tx));

        await expect(update({ partySize: 4 })).resolves.toMatchObject({ hike_id: HIKE_ID });
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(2);
    });

    it('throws CONCURRENT_UPDATE after repeated serialization conflicts', async () => {
        prismaMock.$transaction.mockRejectedValue(serializationConflict());

        await expect(update({ partySize: 4 })).rejects.toMatchObject({ code: 'CONCURRENT_UPDATE' });
        expect(prismaMock.$transaction).toHaveBeenCalledTimes(3);
    });

    it('propagates database errors', async () => {
        tx.hike.findFirst.mockRejectedValue(new Error('DB down'));

        await expect(update({ partySize: 2 })).rejects.toThrow('DB down');
    });
});
