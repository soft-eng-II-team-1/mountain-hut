// MH-20: isolate the DAO from PostgreSQL, keeping the real transaction helper.
import { jest } from '@jest/globals';

const PEOPLE_INCLUDE = { people: { select: { name: true, surname: true, phone: true } } };

const tx = {
    hike: {
        findFirst: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
    },
    hike_notification: { findFirst: jest.fn(), upsert: jest.fn() },
};
const prismaMock = {
    $transaction: jest.fn(),
    popular_hike: { findMany: jest.fn() },
    hike: { findMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn() },
};
jest.unstable_mockModule('../../../prisma.client.ts', () => ({ prisma: prismaMock }));

const { default: HikeDAO, HikeError } = await import('../../dao/HikeDAO.js');
const dao = new HikeDAO();
const HIKER_ID = 'hiker-1';
const START = new Date(Date.now() + 24 * 60 * 60 * 1000);
const END = new Date(START.getTime() + 4 * 60 * 60 * 1000);
const WAYPOINTS = ['Lake', 'Mountain pass'];
const HOUR = 60 * 60 * 1000;
const create = () => dao.createHike(HIKER_ID, 'Summit', 'Follow trail 10', WAYPOINTS,
    START.toISOString(), END.toISOString());

const hiker = {
  user_id: "hiker-1",
  name: "Mario",
  surname: "Rossi",
  email: "mario.rossi@test.it",
  phone: "+39 3331234567",
  emergency_contact: "+39 3339876543",
};

// row as returned by prisma (with extra columns that must not reach the client)
const hikeRow = (overrides = {}) => ({
  hike_id: "hike-1",
  destination: "Rifugio Quintino Sella",
  route: "via the Chiaretto lake",
  waypoints: ["Viso Mozzo", "Lago Fiorenza"],
  date_time_start: new Date(Date.now() - HOUR),
  date_time_end: new Date(Date.now() + 2 * HOUR),
  completed: false,
  hiker_id: "hiker-1",
  hiker,
  ...overrides,
});

beforeEach(() => {
    jest.resetAllMocks();
    prismaMock.$transaction.mockImplementation(async (callback) => callback(tx));
    tx.hike.findFirst.mockResolvedValue(null);
    tx.hike.updateMany.mockResolvedValue({ count: 1 });
    tx.hike.findUnique.mockResolvedValue(hikeRow({ completed: true }));
    tx.hike_notification.findFirst.mockResolvedValue(null);
    prismaMock.hike.findMany.mockResolvedValue([]);
    // MH-22
    prismaMock.hike.findFirst.mockResolvedValue(null);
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
                people: { create: [] }, 
            },
            include: PEOPLE_INCLUDE,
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
                completed: false,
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
  
describe("HikeDAO.getActiveHikes", () => {
  it("queries only hikes not completed and already started (date_time_start <= now)", async () => {
    const before = new Date();
    await dao.getActiveHikes();
    const after = new Date();

    expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(1);
    const {where} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(where.completed).toBe(false);
    expect(where.date_time_start.lte).toBeInstanceOf(Date);
    expect(where.date_time_start.lte.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(where.date_time_start.lte.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it("does not filter on date_time_end, so overdue hikers stay in the list", async () => {
    await dao.getActiveHikes();

    const {where} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(where).not.toHaveProperty("date_time_end");
  });

  it("includes only the hiker contact fields (no password hash or salt)", async () => {
    await dao.getActiveHikes();

    const {include} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(include).toEqual({
      hiker: {
        select: {
          user_id: true,
          name: true,
          surname: true,
          email: true,
          phone: true,
          emergency_contact: true,
        },
      },
      people: { select: { name: true, surname: true, phone: true } },
    });
  });

  it("orders by expected return time, then by departure time", async () => {
    await dao.getActiveHikes();

    const {orderBy} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(orderBy).toEqual([{date_time_end: "asc"}, {date_time_start: "asc"}]);
  });

  it("maps each row to the response shape, dropping completed and hiker_id", async () => {
    const row = hikeRow();
    prismaMock.hike.findMany.mockResolvedValue([row]);

    const result = await dao.getActiveHikes();

    expect(result).toEqual([
      {
        hike_id: row.hike_id,
        destination: row.destination,
        route: row.route,
        waypoints: row.waypoints,
        date_time_start: row.date_time_start,
        date_time_end: row.date_time_end,
        hiker,
      },
    ]);
    expect(result[0]).not.toHaveProperty("completed");
    expect(result[0]).not.toHaveProperty("hiker_id");
  });

  it("keeps the order returned by the database for multiple hikes", async () => {
    prismaMock.hike.findMany.mockResolvedValue([
      hikeRow({hike_id: "hike-a"}),
      hikeRow({hike_id: "hike-b", waypoints: []}),
    ]);

    const result = await dao.getActiveHikes();

    expect(result.map((h) => h.hike_id)).toEqual(["hike-a", "hike-b"]);
    expect(result[1].waypoints).toEqual([]);
  });

  it("returns an empty array when nobody is on a hike", async () => {
    await expect(dao.getActiveHikes()).resolves.toEqual([]);
  });

  it("propagates database errors", async () => {
    prismaMock.hike.findMany.mockRejectedValue(new Error("DB down"));

    await expect(dao.getActiveHikes()).rejects.toThrow("DB down");
  });
});

describe("HikeDAO.getCurrentHike", () => {
  it("queries the first uncompleted hike of the hiker", async () => {
    await dao.getCurrentHike("hiker-1");

    expect(prismaMock.hike.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaMock.hike.findFirst).toHaveBeenCalledWith({
      where: {hiker_id: "hiker-1", completed: false},
      orderBy: [{date_time_start: "asc"}, {date_time_end: "asc"}],
      include: PEOPLE_INCLUDE,
    });
  });

  it("returns an ongoing hike with started: true and without hiker_id", async () => {
    const row = hikeRow();
    prismaMock.hike.findFirst.mockResolvedValue(row);

    const result = await dao.getCurrentHike("hiker-1");

    expect(result).toEqual({
      hike_id: row.hike_id,
      destination: row.destination,
      route: row.route,
      waypoints: row.waypoints,
      date_time_start: row.date_time_start,
      date_time_end: row.date_time_end,
      completed: false,
      started: true,
    });
    expect(result).not.toHaveProperty("hiker_id");
  });

  it("returns a planned hike with started: false", async () => {
    const row = hikeRow({
      date_time_start: new Date(Date.now() + 2 * HOUR),
      date_time_end: new Date(Date.now() + 5 * HOUR),
    });
    prismaMock.hike.findFirst.mockResolvedValue(row);

    const result = await dao.getCurrentHike("hiker-1");

    expect(result).toMatchObject({hike_id: "hike-1", completed: false, started: false});
  });

  it("returns null when the hiker has no uncompleted hike", async () => {
    await expect(dao.getCurrentHike("hiker-1")).resolves.toBeNull();
  });

  it("propagates database errors", async () => {
    prismaMock.hike.findFirst.mockRejectedValue(new Error("DB down"));

    await expect(dao.getCurrentHike("hiker-1")).rejects.toThrow("DB down");
  });
});

describe("HikeDAO.completeHike", () => {
  it("updates only an uncompleted hike belonging to the hiker", async () => {
    await dao.completeHike("hike-1", "hiker-1");

    expect(tx.hike.updateMany).toHaveBeenCalledWith({
      where: {hike_id: "hike-1", hiker_id: "hiker-1", completed: false},
      data: {completed: true},
    });
    expect(tx.hike.findUnique).toHaveBeenCalledWith({
      where: {hike_id: "hike-1"},
      include: PEOPLE_INCLUDE,
    });
  });

  it("marks a started hike as completed with cancelled: false", async () => {
    const row = hikeRow({completed: true});
    tx.hike.findUnique.mockResolvedValue(row);

    const result = await dao.completeHike("hike-1", "hiker-1");

    expect(result).toEqual({
      hike_id: row.hike_id,
      destination: row.destination,
      route: row.route,
      waypoints: row.waypoints,
      date_time_start: row.date_time_start,
      date_time_end: row.date_time_end,
      completed: true,
      started: true,
      cancelled: false,
    });
    expect(result).not.toHaveProperty("hiker_id");
  });

  it("marks a hike completed before start as cancelled: true", async () => {
    const row = hikeRow({
      date_time_start: new Date(Date.now() + 2 * HOUR),
      date_time_end: new Date(Date.now() + 5 * HOUR),
      completed: true,
    });
    tx.hike.findUnique.mockResolvedValue(row);

    const result = await dao.completeHike("hike-1", "hiker-1");

    expect(result).toMatchObject({
      hike_id: "hike-1",
      completed: true,
      started: false,
      cancelled: true,
    });
  });

  it("throws NOT_FOUND if the hike does not exist", async () => {
    tx.hike.updateMany.mockResolvedValue({count: 0});
    tx.hike.findUnique.mockResolvedValue(null);

    const error = await dao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "NOT_FOUND", message: "Hike not found"});
  });

  it("throws NOT_FOUND if the hike belongs to another hiker", async () => {
    tx.hike.updateMany.mockResolvedValue({count: 0});
    tx.hike.findUnique.mockResolvedValue(hikeRow({hiker_id: "hiker-2"}));

    const error = await dao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "NOT_FOUND", message: "Hike not found"});
  });

  it("throws ALREADY_COMPLETED if the hike is already completed", async () => {
    tx.hike.updateMany.mockResolvedValue({count: 0});
    tx.hike.findUnique.mockResolvedValue(hikeRow({completed: true}));

    const error = await dao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "ALREADY_COMPLETED", message: "Hike already completed"});
  });

  it("propagates database errors", async () => {
    tx.hike.updateMany.mockRejectedValue(new Error("DB down"));

    await expect(dao.completeHike("hike-1", "hiker-1")).rejects.toThrow("DB down");
  });
});