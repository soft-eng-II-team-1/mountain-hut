import {jest} from "@jest/globals";

const prismaMock = {
  hike: {findMany: jest.fn()},
};

jest.unstable_mockModule("../../../prisma.client.ts", () => ({
  prisma: prismaMock,
}));

const {default: HikeDAO} = await import("../../dao/HikeDAO.js");

const HOUR = 60 * 60 * 1000;
const hikeDao = new HikeDAO();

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
  jest.clearAllMocks();
  prismaMock.hike.findMany.mockResolvedValue([]);
});

describe("HikeDAO.getActiveHikes", () => {
  it("queries only hikes not completed and already started (date_time_start <= now)", async () => {
    const before = new Date();
    await hikeDao.getActiveHikes();
    const after = new Date();

    expect(prismaMock.hike.findMany).toHaveBeenCalledTimes(1);
    const {where} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(where.completed).toBe(false);
    expect(where.date_time_start.lte).toBeInstanceOf(Date);
    expect(where.date_time_start.lte.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(where.date_time_start.lte.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it("does not filter on date_time_end, so overdue hikers stay in the list", async () => {
    await hikeDao.getActiveHikes();

    const {where} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(where).not.toHaveProperty("date_time_end");
  });

  it("includes only the hiker contact fields (no password hash or salt)", async () => {
    await hikeDao.getActiveHikes();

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
    });
  });

  it("orders by expected return time, then by departure time", async () => {
    await hikeDao.getActiveHikes();

    const {orderBy} = prismaMock.hike.findMany.mock.calls[0][0];
    expect(orderBy).toEqual([{date_time_end: "asc"}, {date_time_start: "asc"}]);
  });

  it("maps each row to the response shape, dropping completed and hiker_id", async () => {
    const row = hikeRow();
    prismaMock.hike.findMany.mockResolvedValue([row]);

    const result = await hikeDao.getActiveHikes();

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

    const result = await hikeDao.getActiveHikes();

    expect(result.map((h) => h.hike_id)).toEqual(["hike-a", "hike-b"]);
    expect(result[1].waypoints).toEqual([]);
  });

  it("returns an empty array when nobody is on a hike", async () => {
    await expect(hikeDao.getActiveHikes()).resolves.toEqual([]);
  });

  it("propagates database errors", async () => {
    prismaMock.hike.findMany.mockRejectedValue(new Error("DB down"));

    await expect(hikeDao.getActiveHikes()).rejects.toThrow("DB down");
  });
});
