import {jest} from "@jest/globals";

const prismaMock = {
  hike: {
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    updateMany: jest.fn(),
  },
};

jest.unstable_mockModule("../../../prisma.client.ts", () => ({
  prisma: prismaMock,
}));

const {default: HikeDAO, HikeError} = await import("../../dao/HikeDAO.js");

const HOUR = 60 * 60 * 1000;
const hikeDao = new HikeDAO();

const hikeRow = (overrides = {}) => ({
  hike_id: "hike-1",
  destination: "Rifugio Quintino Sella",
  route: "via the Chiaretto lake",
  waypoints: ["Viso Mozzo", "Lago Fiorenza"],
  date_time_start: new Date(Date.now() - HOUR),
  date_time_end: new Date(Date.now() + 2 * HOUR),
  completed: false,
  hiker_id: "hiker-1",
  ...overrides,
});

beforeEach(() => {
  jest.clearAllMocks();
  prismaMock.hike.findFirst.mockResolvedValue(null);
  prismaMock.hike.updateMany.mockResolvedValue({count: 1});
  prismaMock.hike.findUnique.mockResolvedValue(hikeRow({completed: true}));
});

describe("HikeDAO.getCurrentHike", () => {
  it("queries the first uncompleted hike of the hiker", async () => {
    await hikeDao.getCurrentHike("hiker-1");

    expect(prismaMock.hike.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaMock.hike.findFirst).toHaveBeenCalledWith({
      where: {hiker_id: "hiker-1", completed: false},
      orderBy: [{date_time_start: "asc"}, {date_time_end: "asc"}],
    });
  });

  it("returns an ongoing hike with started: true and without hiker_id", async () => {
    const row = hikeRow();
    prismaMock.hike.findFirst.mockResolvedValue(row);

    const result = await hikeDao.getCurrentHike("hiker-1");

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

    const result = await hikeDao.getCurrentHike("hiker-1");

    expect(result).toMatchObject({hike_id: "hike-1", completed: false, started: false});
  });

  it("returns null when the hiker has no uncompleted hike", async () => {
    await expect(hikeDao.getCurrentHike("hiker-1")).resolves.toBeNull();
  });

  it("propagates database errors", async () => {
    prismaMock.hike.findFirst.mockRejectedValue(new Error("DB down"));

    await expect(hikeDao.getCurrentHike("hiker-1")).rejects.toThrow("DB down");
  });
});

describe("HikeDAO.completeHike", () => {
  it("updates only an uncompleted hike belonging to the hiker", async () => {
    await hikeDao.completeHike("hike-1", "hiker-1");

    expect(prismaMock.hike.updateMany).toHaveBeenCalledWith({
      where: {hike_id: "hike-1", hiker_id: "hiker-1", completed: false},
      data: {completed: true},
    });
    expect(prismaMock.hike.findUnique).toHaveBeenCalledWith({
      where: {hike_id: "hike-1"},
    });
  });

  it("marks a started hike as completed with cancelled: false", async () => {
    const row = hikeRow({completed: true});
    prismaMock.hike.findUnique.mockResolvedValue(row);

    const result = await hikeDao.completeHike("hike-1", "hiker-1");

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
    prismaMock.hike.findUnique.mockResolvedValue(row);

    const result = await hikeDao.completeHike("hike-1", "hiker-1");

    expect(result).toMatchObject({
      hike_id: "hike-1",
      completed: true,
      started: false,
      cancelled: true,
    });
  });

  it("throws NOT_FOUND if the hike does not exist", async () => {
    prismaMock.hike.updateMany.mockResolvedValue({count: 0});
    prismaMock.hike.findUnique.mockResolvedValue(null);

    const error = await hikeDao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "NOT_FOUND", message: "Hike not found"});
  });

  it("throws NOT_FOUND if the hike belongs to another hiker", async () => {
    prismaMock.hike.updateMany.mockResolvedValue({count: 0});
    prismaMock.hike.findUnique.mockResolvedValue(hikeRow({hiker_id: "hiker-2"}));

    const error = await hikeDao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "NOT_FOUND", message: "Hike not found"});
  });

  it("throws ALREADY_COMPLETED if the hike is already completed", async () => {
    prismaMock.hike.updateMany.mockResolvedValue({count: 0});
    prismaMock.hike.findUnique.mockResolvedValue(hikeRow({completed: true}));

    const error = await hikeDao.completeHike("hike-1", "hiker-1").catch((e) => e);

    expect(error).toBeInstanceOf(HikeError);
    expect(error).toMatchObject({code: "ALREADY_COMPLETED", message: "Hike already completed"});
  });

  it("propagates database errors", async () => {
    prismaMock.hike.updateMany.mockRejectedValue(new Error("DB down"));

    await expect(hikeDao.completeHike("hike-1", "hiker-1")).rejects.toThrow("DB down");
  });
});
