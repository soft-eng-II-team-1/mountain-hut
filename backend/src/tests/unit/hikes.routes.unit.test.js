import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const daoMock = { createHike: jest.fn(), getPopularHikes: jest.fn(), getActiveHikes: jest.fn() };
class HikeError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
jest.unstable_mockModule('../../dao/HikeDAO.js', () => ({
    default: function HikeDAO() { return daoMock; },
    HikeError,
}));
const { default: hikeRoutes } = await import('../../routes/hikes.js');

const USER_ID = '33333333-3333-4333-8333-333333333333';
const app = express();
app.use(express.json());
// Authentication is exercised with real sessions in the integration suite.
app.use((req, res, next) => {
    const role = req.get('x-test-role') ?? 'hiker';
    req.isAuthenticated = () => role !== 'none';
    req.user = role !== 'none' ? { user_id: USER_ID, role } : undefined;
    next();
});
app.use('/api/hikes', hikeRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));

const HOUR = 60 * 60 * 1000;
const body = () => ({
    destination: 'Summit',
    route: 'Follow trail 10',
    waypoints: ['Lake', 'Mountain pass'],
    date_time_start: new Date(Date.now() + 24 * HOUR).toISOString(),
    date_time_end: new Date(Date.now() + 28 * HOUR).toISOString(),
});
const post = (payload) => request(app).post('/api/hikes').send(payload);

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

const getActive = (role = 'none') => request(app).get('/api/hikes/active').set('x-test-role', role);

beforeEach(() => {
    jest.resetAllMocks();
    daoMock.getActiveHikes.mockResolvedValue([activeHike]);

});

describe('POST /api/hikes - route unit tests', () => {
    it('trims text, uses the authenticated hiker ID and returns the created hike', async () => {
        const payload = body();
        const saved = { hike_id: 'hike-1', hiker_id: USER_ID, ...payload, completed: false };
        daoMock.createHike.mockResolvedValue(saved);

        const response = await post({
            ...payload, destination: '  Summit  ', route: '  Follow trail 10  ',
            waypoints: ['  Lake  ', 'Mountain pass'], hiker_id: 'someone-else',
        }).expect(201);

        expect(daoMock.createHike).toHaveBeenCalledWith(USER_ID, payload.destination, payload.route,
            payload.waypoints, payload.date_time_start, payload.date_time_end);
        expect(response.body).toEqual(saved);
    });

    it.each([
        ['missing destination', { destination: undefined }],
        ['blank destination', { destination: '   ' }],
        ['missing route', { route: undefined }],
        ['blank route', { route: '   ' }],
        ['waypoints are not an array', { waypoints: 'Lake' }],
        ['a waypoint is not a string', { waypoints: [42] }],
        ['missing departure', { date_time_start: undefined }],
        ['invalid departure', { date_time_start: 'not-a-date' }],
        ['missing return', { date_time_end: undefined }],
        ['invalid return', { date_time_end: 'not-a-date' }],
    ])('rejects invalid input: %s', async (_, changes) => {
        await post({ ...body(), ...changes }).expect(422);

        expect(daoMock.createHike).not.toHaveBeenCalled();
    });

    it.each([0, -HOUR])('rejects a return at or before departure (offset %i)', async (offset) => {
        const payload = body();
        payload.date_time_end = new Date(new Date(payload.date_time_start).getTime() + offset).toISOString();

        await post(payload).expect(422);

        expect(daoMock.createHike).not.toHaveBeenCalled();
    });

    it('rejects registration after departure', async () => {
        await post({ ...body(), date_time_start: new Date(Date.now() - HOUR).toISOString() }).expect(422);

        expect(daoMock.createHike).not.toHaveBeenCalled();
    });

    it('translates an overlap error to HTTP 409', async () => {
        const message = 'The hike overlaps with an existing hike of the hiker';
        daoMock.createHike.mockRejectedValue(new HikeError('HIKE_OVERLAP', message));

        const response = await post(body()).expect(409);

        expect(response.body).toEqual({ error: message });
    });

    it('passes unexpected failures to the error handler', async () => {
        daoMock.createHike.mockRejectedValue(new Error('Database unavailable'));

        const response = await post(body()).expect(500);

        expect(response.body).toEqual({ error: 'Internal server error' });
    });
});

describe('GET /api/hikes/popular - route unit tests', () => {
    it('returns the popular hikes', async () => {
        const rows = [{ popular_hike_id: 'p1', destination: 'Monviso', route: 'r', waypoints: ['Lake'] }];
        daoMock.getPopularHikes.mockResolvedValue(rows);

        const response = await request(app).get('/api/hikes/popular').expect(200);
        expect(response.body).toEqual(rows);
    });

    it('returns an empty array when there are no popular hikes', async () => {
        daoMock.getPopularHikes.mockResolvedValue([]);
        const response = await request(app).get('/api/hikes/popular').expect(200);
        expect(response.body).toEqual([]);
    });

    it('passes unexpected failures to the error handler', async () => {
        daoMock.getPopularHikes.mockRejectedValue(new Error('Database unavailable'));
        await request(app).get('/api/hikes/popular').expect(500);
    });
});  

describe("GET /api/hikes/active", () => {
  it("responds 200 with the active hikes to an employee", async () => {
    const res = await getActive("employee").expect(200);

    expect(res.body).toEqual([activeHike]);
    expect(daoMock.getActiveHikes).toHaveBeenCalledTimes(1);
  });

  it("responds 200 with an empty array when nobody is on a hike", async () => {
    daoMock.getActiveHikes.mockResolvedValue([]);

    const res = await getActive("employee").expect(200);

    expect(res.body).toEqual([]);
  });

  it("responds 401 if not logged in", async () => {
    await getActive().expect(401);

    expect(daoMock.getActiveHikes).not.toHaveBeenCalled();
  });

  it.each(["hiker", "warden"])("responds 403 to a %s", async (role) => {
    await getActive(role).expect(403);

    expect(daoMock.getActiveHikes).not.toHaveBeenCalled();
  });

  it("responds 500 when the DAO throws", async () => {
    daoMock.getActiveHikes.mockRejectedValue(new Error("DB down"));

    const res = await getActive("employee").expect(500);

    expect(res.body).toEqual({error: "Internal server error"});
  });
});
