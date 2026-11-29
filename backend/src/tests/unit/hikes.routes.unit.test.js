// MH-21 - View active hikes
import {jest} from "@jest/globals";
import express from "express";
import request from "supertest";

const hikeDaoMock = {
  getActiveHikes: jest.fn(),
};

// the router does `new HikeDAO()`, so the mock must be a constructible class
jest.unstable_mockModule("../../dao/HikeDAO.js", () => ({
  default: class {
    getActiveHikes(...args) {
      return hikeDaoMock.getActiveHikes(...args);
    }
  },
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
// same error handler as app.js
app.use((err, req, res, next) => {
  res.status(500).json({error: "Internal server error"});
});

const activeHike = {
  hike_id: "hike-1",
  destination: "Rifugio Quintino Sella",
  route: "via the Chiaretto lake",
  waypoints: ["Viso Mozzo"],
  date_time_start: "2026-11-29T08:00:00.000Z",
  date_time_end: "2026-11-29T16:00:00.000Z",
  hiker: {
    user_id: "hiker-1",
    name: "Mario",
    surname: "Rossi",
    email: "mario.rossi@test.it",
    phone: "+39 3331234567",
    emergency_contact: null,
  },
};

const getActive = (role) => {
  const req = request(app).get("/api/hikes/active");
  return role ? req.set("x-test-role", role) : req;
};

beforeEach(() => {
  jest.resetAllMocks();
  hikeDaoMock.getActiveHikes.mockResolvedValue([activeHike]);
});

describe("GET /api/hikes/active", () => {
  it("responds 200 with the active hikes to an employee", async () => {
    const res = await getActive("employee").expect(200);

    expect(res.body).toEqual([activeHike]);
    expect(hikeDaoMock.getActiveHikes).toHaveBeenCalledTimes(1);
  });

  it("responds 200 with an empty array when nobody is on a hike", async () => {
    hikeDaoMock.getActiveHikes.mockResolvedValue([]);

    const res = await getActive("employee").expect(200);

    expect(res.body).toEqual([]);
  });

  it("responds 401 if not logged in", async () => {
    await getActive().expect(401);

    expect(hikeDaoMock.getActiveHikes).not.toHaveBeenCalled();
  });

  it.each(["hiker", "warden"])("responds 403 to a %s", async (role) => {
    await getActive(role).expect(403);

    expect(hikeDaoMock.getActiveHikes).not.toHaveBeenCalled();
  });

  it("responds 500 when the DAO throws", async () => {
    hikeDaoMock.getActiveHikes.mockRejectedValue(new Error("DB down"));

    const res = await getActive("employee").expect(500);

    expect(res.body).toEqual({error: "Internal server error"});
  });
});
