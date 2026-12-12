// MH-23: validation and error mapping of the party information, DAO mocked.
import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const daoMock = {
    createHike: jest.fn(), updateParty: jest.fn(), getPopularHikes: jest.fn(), getActiveHikes: jest.fn(),
    getCurrentHike: jest.fn(), completeHike: jest.fn(),
};
class HikeError extends Error {
    constructor(code, message) { super(message); this.code = code; }
}
jest.unstable_mockModule('../../dao/HikeDAO.js', () => ({
    default: function HikeDAO() { return daoMock; },
    HikeError,
}));
const { default: hikeRoutes } = await import('../../routes/hikes.js');

const USER_ID = '33333333-3333-4333-8333-333333333333';
const HIKE_ID = '11111111-1111-4111-8111-111111111111';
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
const hikeBody = (party = {}) => ({
    destination: 'Summit',
    route: 'Follow trail 10',
    waypoints: ['Lake'],
    date_time_start: new Date(Date.now() + 24 * HOUR).toISOString(),
    date_time_end: new Date(Date.now() + 28 * HOUR).toISOString(),
    ...party,
});
const giulia = { name: 'Giulia', surname: 'Bianchi', phone: '+39 3331112222' };

const post = (payload) => request(app).post('/api/hikes').send(payload);
const patch = (payload, { hikeId = HIKE_ID, role = 'hiker' } = {}) =>
    request(app).patch(`/api/hikes/${hikeId}/party`).set('x-test-role', role).send(payload);

const updatedHike = {
    hike_id: HIKE_ID,
    destination: 'Summit',
    route: 'Follow trail 10',
    waypoints: ['Lake'],
    date_time_start: '2026-12-20T08:00:00.000Z',
    date_time_end: '2026-12-20T12:00:00.000Z',
    completed: false,
    started: false,
    party_size: 3,
    people: [giulia],
};

// invalid companion lists, shared by POST and PATCH
const invalidPeople = [
    ['people is not an array', { party_size: 2, people: 'Giulia' }],
    ['a companion is null', { party_size: 2, people: [null] }],
    ['a companion is a string', { party_size: 2, people: ['Giulia Bianchi'] }],
    ['a companion is an array', { party_size: 2, people: [['Giulia', 'Bianchi']] }],
    ['missing name', { party_size: 2, people: [{ surname: 'Bianchi' }] }],
    ['blank name', { party_size: 2, people: [{ name: '   ', surname: 'Bianchi' }] }],
    ['name is not a string', { party_size: 2, people: [{ name: 42, surname: 'Bianchi' }] }],
    ['name too long', { party_size: 2, people: [{ name: 'a'.repeat(51), surname: 'Bianchi' }] }],
    ['missing surname', { party_size: 2, people: [{ name: 'Giulia' }] }],
    ['blank surname', { party_size: 2, people: [{ name: 'Giulia', surname: '' }] }],
    ['surname is not a string', { party_size: 2, people: [{ name: 'Giulia', surname: true }] }],
    ['surname too long', { party_size: 2, people: [{ name: 'Giulia', surname: 'b'.repeat(51) }] }],
    ['phone is not a string', { party_size: 2, people: [{ ...giulia, phone: 3331112222 }] }],
    ['phone contains letters', { party_size: 2, people: [{ ...giulia, phone: '333-abc' }] }],
    ['phone too short', { party_size: 2, people: [{ ...giulia, phone: '12345' }] }],
    ['phone too long', { party_size: 2, people: [{ ...giulia, phone: '1'.repeat(21) }] }],
];
const invalidPartySize = [
    ['zero', 0], ['negative', -1], ['decimal', 1.5], ['string', '3'], ['null', null],
    ['above the integer range', 2147483648],
];

beforeEach(() => {
    jest.resetAllMocks();
    daoMock.createHike.mockResolvedValue({ hike_id: 'hike-1' });
    daoMock.updateParty.mockResolvedValue(updatedHike);
});

describe('POST /api/hikes - MH-23 party information', () => {
    it('passes no party information to the DAO when it is omitted', async () => {
        const payload = hikeBody();

        await post(payload).expect(201);

        expect(daoMock.createHike).toHaveBeenCalledWith(USER_ID, payload.destination, payload.route,
            payload.waypoints, payload.date_time_start, payload.date_time_end,
            { partySize: undefined, people: undefined });
    });

    it('passes the party size without companion details', async () => {
        await post(hikeBody({ party_size: 4 })).expect(201);

        expect(daoMock.createHike.mock.calls[0][6]).toEqual({ partySize: 4, people: undefined });
    });

    it('passes trimmed companion details, with optional phone normalized to null', async () => {
        await post(hikeBody({
            party_size: 4,
            people: [
                { name: '  Giulia ', surname: ' Bianchi  ', phone: ' +39 3331112222 ', extra: 'dropped' },
                { name: 'Luca', surname: 'Verdi' },
                { name: 'Anna', surname: 'Neri', phone: '' },
                { name: 'Marco', surname: 'Gialli', phone: null },
            ],
        })).expect(201);

        expect(daoMock.createHike.mock.calls[0][6]).toEqual({
            partySize: 4,
            people: [
                giulia,
                { name: 'Luca', surname: 'Verdi', phone: null },
                { name: 'Anna', surname: 'Neri', phone: null },
                { name: 'Marco', surname: 'Gialli', phone: null },
            ],
        });
    });

    it('accepts an empty companion list', async () => {
        await post(hikeBody({ party_size: 3, people: [] })).expect(201);

        expect(daoMock.createHike.mock.calls[0][6]).toEqual({ partySize: 3, people: [] });
    });

    it.each(invalidPartySize)('rejects a party_size that is %s', async (_, partySize) => {
        const res = await post(hikeBody({ party_size: partySize })).expect(422);

        expect(res.body.error).toContain('party_size must be a positive integer');
        expect(daoMock.createHike).not.toHaveBeenCalled();
    });

    it.each(invalidPeople)('rejects invalid companions: %s', async (_, party) => {
        await post(hikeBody(party)).expect(422);

        expect(daoMock.createHike).not.toHaveBeenCalled();
    });

    it('translates an INVALID_PARTY error from the DAO to HTTP 422', async () => {
        const message = 'The number of companions cannot exceed party_size - 1';
        daoMock.createHike.mockRejectedValue(new HikeError('INVALID_PARTY', message));

        const res = await post(hikeBody({ party_size: 1, people: [giulia] })).expect(422);

        expect(res.body).toEqual({ error: message });
    });

    it('translates a HIKE_STARTED error from the DAO to HTTP 400', async () => {
        const message = 'Party information can be saved only before the hike starts';
        daoMock.createHike.mockRejectedValue(new HikeError('HIKE_STARTED', message));

        const res = await post(hikeBody()).expect(400);

        expect(res.body).toEqual({ error: message });
    });

    it('maps an unknown HikeError code to 500', async () => {
        daoMock.createHike.mockRejectedValue(new HikeError('SOMETHING_ELSE', 'Unexpected'));

        await post(hikeBody()).expect(500);
    });
});

describe('PATCH /api/hikes/:hikeId/party', () => {
    it('updates party size and companions of the authenticated hiker and returns the hike', async () => {
        const res = await patch({ party_size: 3, people: [giulia] }).expect(200);

        expect(res.body).toEqual(updatedHike);
        expect(daoMock.updateParty).toHaveBeenCalledWith(HIKE_ID, USER_ID, { partySize: 3, people: [giulia] });
    });

    it('accepts only party_size, leaving people undefined so the DAO keeps them', async () => {
        await patch({ party_size: 5 }).expect(200);

        expect(daoMock.updateParty).toHaveBeenCalledWith(HIKE_ID, USER_ID, { partySize: 5, people: undefined });
    });

    it('accepts only people, leaving party_size undefined so the DAO keeps it', async () => {
        await patch({ people: [{ name: 'Luca', surname: 'Verdi' }] }).expect(200);

        expect(daoMock.updateParty).toHaveBeenCalledWith(HIKE_ID, USER_ID, {
            partySize: undefined, people: [{ name: 'Luca', surname: 'Verdi', phone: null }],
        });
    });

    it('accepts an empty people list to remove all the known companions', async () => {
        await patch({ people: [] }).expect(200);

        expect(daoMock.updateParty).toHaveBeenCalledWith(HIKE_ID, USER_ID, { partySize: undefined, people: [] });
    });

    it('takes the hiker from the session, ignoring ids in the body', async () => {
        await patch({ party_size: 2, hiker_id: 'other', user_id: 'other' }).expect(200);

        expect(daoMock.updateParty).toHaveBeenCalledWith(HIKE_ID, USER_ID, { partySize: 2, people: undefined });
    });

    it.each([
        ['an empty body', {}],
        ['only unrelated fields', { destination: 'Elsewhere' }],
    ])('responds 422 to %s', async (_, payload) => {
        const res = await patch(payload).expect(422);

        expect(res.body.error).toContain('Provide party_size or people');
        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it('responds 422 to a JSON array body', async () => {
        await patch([{ party_size: 2 }]).expect(422);

        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it.each(invalidPartySize)('rejects a party_size that is %s', async (_, partySize) => {
        const res = await patch({ party_size: partySize }).expect(422);

        expect(res.body.error).toContain('party_size must be a positive integer');
        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it.each(invalidPeople)('rejects invalid companions: %s', async (_, party) => {
        await patch(party).expect(422);

        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it.each(['abc', '42', `${HIKE_ID}0`])('responds 422 if hikeId is not a valid UUID (%s)', async (id) => {
        const res = await patch({ party_size: 2 }, { hikeId: id }).expect(422);

        expect(res.body.error).toContain('hikeId must be a valid UUID');
        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it('responds 401 if not logged in', async () => {
        await patch({ party_size: 2 }, { role: 'none' }).expect(401);

        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it.each(['employee', 'warden'])('responds 403 to a %s', async (role) => {
        await patch({ party_size: 2 }, { role }).expect(403);

        expect(daoMock.updateParty).not.toHaveBeenCalled();
    });

    it.each([
        ['NOT_FOUND', 404, 'Hike not found'],
        ['ALREADY_COMPLETED', 409, 'Hike already completed'],
        ['CONCURRENT_UPDATE', 409, 'The hikes are being modified by someone else, please try again'],
        ['HIKE_STARTED', 400, 'Party information can be saved only before the hike starts'],
        ['INVALID_PARTY', 422, 'The number of companions cannot exceed party_size - 1'],
    ])('maps %s to status %i', async (code, status, message) => {
        daoMock.updateParty.mockRejectedValue(new HikeError(code, message));

        const res = await patch({ party_size: 2 }).expect(status);

        expect(res.body).toEqual({ error: message });
    });

    it('maps an unknown HikeError code to 500', async () => {
        daoMock.updateParty.mockRejectedValue(new HikeError('SOMETHING_ELSE', 'Unexpected'));

        await patch({ party_size: 2 }).expect(500);
    });

    it('passes unexpected failures to the error handler', async () => {
        daoMock.updateParty.mockRejectedValue(new Error('DB down'));

        const res = await patch({ party_size: 2 }).expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});
