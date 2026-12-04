import {jest} from "@jest/globals";
import express from "express";
import request from "supertest";

const hikeDaoMock = {
  getCurrentHike: jest.fn(),
  completeHike: jest.fn(),
};

class HikeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

jest.unstable_mockModule("../../dao/HikeDAO.js", () => ({
  default: function HikeDAO() {
    return hikeDaoMock;
  },
  HikeError,
}));

const {default: hikeRoutes} = await import("../../routes/hikes.js");

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const role = req.get("x-test-role");
  req.isAuthenticated = () => Boolean(role);
  req.user = role ? {user_id: "user-1", role} : undefined;
  next();
});
app.use("/api/hikes", hikeRoutes);
app.use((err, req, res, next) => {
  res.status(500).json({error: "Internal server error"});
});

const HIKE_ID = "11111111-1111-4111-8111-111111111111";

const ownHike = {
  hike_id: HIKE_ID,
  destination: "Rifugio Quintino Sella",
  route: "via the Chiaretto lake",
  waypoints: ["Viso Mozzo"],
  date_time_start: "2026-12-01T08:00:00.000Z",
  date_time_end: "2026-12-01T16:00:00.000Z",
  completed: false,
  started: true,
};

const completedHike = {
  ...ownHike,
  completed: true,
  cancelled: false,
};

const getCurrent = (role) => {
  const req = request(app).get("/api/hikes/current");
  return role ? req.set("x-test-role", role) : req;
};

const complete = (hikeId = HIKE_ID, role = "hiker") => {
  const req = request(app).patch(`/api/hikes/${hikeId}/complete`);
  return role ? req.set("x-test-role", role) : req;
};

beforeEach(() => {
  jest.resetAllMocks();
  hikeDaoMock.getCurrentHike.mockResolvedValue(ownHike);
  hikeDaoMock.completeHike.mockResolvedValue(completedHike);
});

describe("GET /api/hikes/current", () => {
  it("responds 200 with the current hike to a hiker", async () => {
    const res = await getCurrent("hiker").expect(200);

    expect(res.body).toEqual(ownHike);
    expect(hikeDaoMock.getCurrentHike).toHaveBeenCalledWith("user-1");
  });

  it("responds 200 with null when the hiker has no current hike", async () => {
    hikeDaoMock.getCurrentHike.mockResolvedValue(null);

    const res = await getCurrent("hiker").expect(200);

    expect(res.body).toBeNull();
  });

  it("responds 401 if not logged in", async () => {
    await getCurrent().expect(401);

    expect(hikeDaoMock.getCurrentHike).not.toHaveBeenCalled();
  });

  it.each(["employee", "warden"])("responds 403 to a %s", async (role) => {
    await getCurrent(role).expect(403);

    expect(hikeDaoMock.getCurrentHike).not.toHaveBeenCalled();
  });

  it("responds 500 when the DAO throws", async () => {
    hikeDaoMock.getCurrentHike.mockRejectedValue(new Error("DB down"));

    const res = await getCurrent("hiker").expect(500);

    expect(res.body).toEqual({error: "Internal server error"});
  });
});

describe("PATCH /api/hikes/:hikeId/complete", () => {
  it("responds 200 and confirms safe arrival on a started hike", async () => {
    const res = await complete().expect(200);

    expect(res.body).toEqual(completedHike);
    expect(hikeDaoMock.completeHike).toHaveBeenCalledWith(HIKE_ID, "user-1");
  });

  it("responds 200 with cancelled: true when completed before start", async () => {
    const cancelledHike = {...ownHike, completed: true, started: false, cancelled: true};
    hikeDaoMock.completeHike.mockResolvedValue(cancelledHike);

    const res = await complete().expect(200);

    expect(res.body).toEqual(cancelledHike);
  });

  it("takes the hiker from the session and ignores the body", async () => {
    await complete().send({hiker_id: "other", user_id: "other"}).expect(200);

    expect(hikeDaoMock.completeHike).toHaveBeenCalledWith(HIKE_ID, "user-1");
  });

  it("responds 401 if not logged in", async () => {
    await complete(HIKE_ID, null).expect(401);

    expect(hikeDaoMock.completeHike).not.toHaveBeenCalled();
  });

  it.each(["employee", "warden"])("responds 403 to a %s", async (role) => {
    await complete(HIKE_ID, role).expect(403);

    expect(hikeDaoMock.completeHike).not.toHaveBeenCalled();
  });

  it.each(["abc", "42", `${HIKE_ID}0`])("responds 422 if hikeId is not a valid UUID (%s)", async (id) => {
    const res = await complete(id).expect(422);

    expect(res.body.error).toContain("hikeId must be a valid UUID");
    expect(hikeDaoMock.completeHike).not.toHaveBeenCalled();
  });

  it.each([
    ["NOT_FOUND", 404, "Hike not found"],
    ["ALREADY_COMPLETED", 409, "Hike already completed"],
  ])("maps %s to status %i", async (code, status, message) => {
    hikeDaoMock.completeHike.mockRejectedValue(new HikeError(code, message));

    const res = await complete().expect(status);

    expect(res.body).toEqual({error: message});
  });

  it("responds 500 when the DAO throws", async () => {
    hikeDaoMock.completeHike.mockRejectedValue(new Error("DB down"));

    const res = await complete().expect(500);

    expect(res.body).toEqual({error: "Internal server error"});
  });
});
