import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

// SlotDAO mock: the router creates its DAO with "new SlotDAO()", which returns this object
const slotDaoMock = {
    getSlots: jest.fn(),
    getAvailableSlots: jest.fn(),
    getSlotById: jest.fn(),
    createSlot: jest.fn(),
    updateSlot: jest.fn(),
    deleteSlot: jest.fn(),
    copyWeek: jest.fn(),
};

class SlotError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

jest.unstable_mockModule('../../dao/SlotDAO.js', () => ({
    default: function SlotDAO() { return slotDaoMock; },
    SlotError,
}));

const { default: slotRoutes } = await import('../../routes/slots.js');

// Small app with only the slot routes. The "x-test-role" header replaces the passport session,
// so the real isStaff middleware is used without logging in
const app = express();
app.use(express.json());
app.use((req, res, next) => {
    const role = req.get('x-test-role');
    req.isAuthenticated = () => Boolean(role);
    req.user = role ? { role } : undefined;
    next();
});
app.use('/api/slots', slotRoutes);
app.use((err, req, res, next) => res.status(500).json({ error: 'Internal server error' }));

const HOUR = 60 * 60 * 1000;
const SLOT_ID = '11111111-1111-4111-8111-111111111111';
const TABLE_ID = '22222222-2222-4222-8222-222222222222';

// Valid body: a one hour slot starting tomorrow, with one table
const validBody = () => ({
    date_time_start: new Date(Date.now() + 24 * HOUR).toISOString(),
    date_time_end: new Date(Date.now() + 25 * HOUR).toISOString(),
    table_ids: [TABLE_ID],
});

const slot = {
    slot_id: SLOT_ID,
    date_time_start: '2030-07-01T12:00:00.000Z',
    date_time_end: '2030-07-01T13:00:00.000Z',
    tables: [{ table_id: TABLE_ID, number: 'T1', seats: 4 }],
    total_seats: 4,
};

const validCopyWeekBody = {
    source_week_start: '2030-07-01',
    target_week_start: '2030-07-08',
    include_menu: true,
};

const validCopyWeekSlotsResponse = {
    week_start: validCopyWeekBody.target_week_start,
    slots: [
        {
            slot_id: "11111111-1111-4111-8111-111111111111",
            date_time_start: "2030-07-08T12:00:00.000Z",
            date_time_end: "2030-07-08T13:00:00.000Z",
            menu: "Lunch",
            tables: [
                {
                    table_id: "22222222-2222-4222-8222-222222222222",
                    number: "T1",
                    seats: 4,
                }
            ],
            total_seats: 4,
        },
        {
            slot_id: "33333333-3333-4333-8333-333333333333",
            date_time_start: "2030-07-09T18:00:00.000Z",
            date_time_end: "2030-07-09T19:00:00.000Z",
            menu: "Dinner",
            tables: [
                {
                    table_id: "22222222-2222-4222-8222-222222222222",
                    number: "T1",
                    seats: 4,
                }
            ],
            total_seats: 4,
        }
    ],
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('Slot routes - authorization', () => {
    it('responds 401 if not logged in', async () => {
        await request(app).get('/api/slots').expect(401);

        expect(slotDaoMock.getSlots).not.toHaveBeenCalled();
    });

    it('responds 403 if logged in as hiker', async () => {
        await request(app).post('/api/slots').set('x-test-role', 'hiker').send(validBody()).expect(403);

        expect(slotDaoMock.createSlot).not.toHaveBeenCalled();
    });

    it('lets the warden manage the slots too', async () => {
        slotDaoMock.getSlots.mockResolvedValue([]);

        await request(app).get('/api/slots').set('x-test-role', 'warden').expect(200);
    });
});

describe('GET /api/slots', () => {
    it('returns the list of slots', async () => {
        slotDaoMock.getSlots.mockResolvedValue([slot]);

        const res = await request(app).get('/api/slots').set('x-test-role', 'employee').expect(200);

        expect(res.body).toEqual([slot]);
    });

    it('passes the "from" and "to" filters as dates', async () => {
        slotDaoMock.getSlots.mockResolvedValue([]);

        await request(app).get('/api/slots?from=2030-07-01&to=2030-07-02').set('x-test-role', 'employee').expect(200);

        expect(slotDaoMock.getSlots).toHaveBeenCalledWith(new Date('2030-07-01'), new Date('2030-07-02'));
    });

    it('responds 422 if "from" is not a date', async () => {
        await request(app).get('/api/slots?from=yesterday').set('x-test-role', 'employee').expect(422);

        expect(slotDaoMock.getSlots).not.toHaveBeenCalled();
    });

    it('responds 500 if the database fails', async () => {
        slotDaoMock.getSlots.mockRejectedValue(new Error('DB down'));

        const res = await request(app).get('/api/slots').set('x-test-role', 'employee').expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});

describe('GET /api/slots/available', () => {
    const validQuery = {
        partySize: '3',
        from: '2030-07-01T10:00:00.000Z',
        to: '2030-07-01T18:00:00.000Z',
    };

    it('returns available slots and passes converted query values to the DAO', async () => {
        const availableSlots = [{
            slot_id: SLOT_ID,
            date_time_start: '2030-07-01T12:00:00.000Z',
            date_time_end: '2030-07-01T13:00:00.000Z',
            free_seats: 4,
        }];
        slotDaoMock.getAvailableSlots.mockResolvedValue(availableSlots);

        const res = await request(app).get('/api/slots/available').query(validQuery).expect(200);

        expect(res.body).toEqual(availableSlots);
        expect(slotDaoMock.getAvailableSlots).toHaveBeenCalledWith({
            partySize: 3,
            from: new Date(validQuery.from),
            to: new Date(validQuery.to),
        });
    });

    it('responds 422 if required query parameters are missing', async () => {
        await request(app).get('/api/slots/available').expect(422);

        expect(slotDaoMock.getAvailableSlots).not.toHaveBeenCalled();
    });

    it.each([
        ['partySize is not an integer', { partySize: 'two' }],
        ['partySize is not positive', { partySize: '0' }],
        ['from is not a date', { from: 'tomorrow' }],
        ['to is not after from', { to: validQuery.from }],
    ])('responds 422 when %s', async (_case, override) => {
        await request(app).get('/api/slots/available').query({ ...validQuery, ...override }).expect(422);

        expect(slotDaoMock.getAvailableSlots).not.toHaveBeenCalled();
    });

    it('responds 500 if the DAO fails', async () => {
        slotDaoMock.getAvailableSlots.mockRejectedValue(new Error('DB down'));

        const res = await request(app).get('/api/slots/available').query(validQuery).expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});

describe('GET /api/slots/:slotId', () => {
    it('returns the slot', async () => {
        slotDaoMock.getSlotById.mockResolvedValue(slot);

        const res = await request(app).get(`/api/slots/${SLOT_ID}`).expect(200);

        expect(res.body).toEqual(slot);
        expect(slotDaoMock.getSlotById).toHaveBeenCalledWith(SLOT_ID);
    });

    // MH-11: meal times and menu are public, hikers included (the other slot routes stay staff only)
    it('shows the meal times and the menu to anonymous users and hikers', async () => {
        const mealDetails = {
            ...slot,
            menu: '- Polenta',
            menu_blocks: [{ type: 'list', items: [{ content: [{ type: 'text', text: 'Polenta' }], children: [] }] }],
        };
        slotDaoMock.getSlotById.mockResolvedValue(mealDetails);

        const anonymous = await request(app).get(`/api/slots/${SLOT_ID}`).expect(200);
        const asHiker = await request(app).get(`/api/slots/${SLOT_ID}`).set('x-test-role', 'hiker').expect(200);

        expect(anonymous.body).toEqual(mealDetails);
        expect(asHiker.body).toEqual(mealDetails);
    });

    it('responds 404 if the slot does not exist', async () => {
        slotDaoMock.getSlotById.mockRejectedValue(new SlotError('SLOT_NOT_FOUND', 'Slot not found'));

        const res = await request(app).get(`/api/slots/${SLOT_ID}`).expect(404);

        expect(res.body).toEqual({ error: 'Slot not found' });
    });

    it('responds 422 if the id is not a UUID', async () => {
        await request(app).get('/api/slots/abc').expect(422);

        expect(slotDaoMock.getSlotById).not.toHaveBeenCalled();
    });
});

describe('POST /api/slots', () => {
    it('creates the slot and responds 201', async () => {
        const body = validBody();
        slotDaoMock.createSlot.mockResolvedValue(slot);

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(body).expect(201);

        expect(res.body).toEqual(slot);
        expect(slotDaoMock.createSlot).toHaveBeenCalledWith({
            start: new Date(body.date_time_start),
            end: new Date(body.date_time_end),
            tableIds: [TABLE_ID],
        });
    });

    it('responds 422 if the slot starts in the past', async () => {
        const body = { ...validBody(), date_time_start: new Date(Date.now() - HOUR).toISOString() };

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(body).expect(422);

        expect(res.body.error).toContain('date_time_start must be in the future');
        expect(slotDaoMock.createSlot).not.toHaveBeenCalled();
    });

    it('responds 422 if the slot ends before it starts', async () => {
        const body = validBody();
        body.date_time_end = new Date(Date.now() + 23 * HOUR).toISOString();

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(body).expect(422);

        expect(res.body.error).toContain('date_time_end must be after date_time_start');
        expect(slotDaoMock.createSlot).not.toHaveBeenCalled();
    });

    it('responds 422 if a table id is not valid', async () => {
        const body = { ...validBody(), table_ids: ['T1'] };

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(body).expect(422);

        expect(res.body.error).toContain('each table id must be a valid UUID');
        expect(slotDaoMock.createSlot).not.toHaveBeenCalled();
    });

    it('responds 409 if the slot overlaps another one', async () => {
        slotDaoMock.createSlot.mockRejectedValue(new SlotError('SLOT_OVERLAP', 'The slot overlaps with an existing slot'));

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(validBody()).expect(409);

        expect(res.body).toEqual({ error: 'The slot overlaps with an existing slot' });
    });

    it('responds 422 if a table does not exist', async () => {
        slotDaoMock.createSlot.mockRejectedValue(new SlotError('TABLE_NOT_FOUND', 'One or more tables do not exist'));

        await request(app).post('/api/slots').set('x-test-role', 'employee').send(validBody()).expect(422);
    });

    it('responds 400 for a slot error without a specific status', async () => {
        slotDaoMock.createSlot.mockRejectedValue(new SlotError('UNKNOWN', 'Something went wrong'));

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(validBody()).expect(400);

        expect(res.body).toEqual({ error: 'Something went wrong' });
    });

    it('responds 500 on unexpected errors', async () => {
        slotDaoMock.createSlot.mockRejectedValue(new Error('DB down'));

        const res = await request(app).post('/api/slots').set('x-test-role', 'employee').send(validBody()).expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});

describe('PUT /api/slots/:slotId', () => {
    it('updates the slot and responds 200', async () => {
        slotDaoMock.updateSlot.mockResolvedValue(slot);

        const res = await request(app).put(`/api/slots/${SLOT_ID}`).set('x-test-role', 'employee').send(validBody()).expect(200);

        expect(res.body).toEqual(slot);
        expect(slotDaoMock.updateSlot).toHaveBeenCalledWith(SLOT_ID, expect.objectContaining({ tableIds: [TABLE_ID] }));
    });

    it('responds 409 if a removed table has reservations', async () => {
        slotDaoMock.updateSlot.mockRejectedValue(
            new SlotError('HAS_RESERVATIONS', 'Cannot remove a table that has reservations in this slot'),
        );

        await request(app).put(`/api/slots/${SLOT_ID}`).set('x-test-role', 'employee').send(validBody()).expect(409);
    });

    it('responds 409 if the slot is being modified concurrently', async () => {
        slotDaoMock.updateSlot.mockRejectedValue(
            new SlotError('CONCURRENT_UPDATE', 'The slots are being modified by someone else, please try again'),
        );

        await request(app).put(`/api/slots/${SLOT_ID}`).set('x-test-role', 'employee').send(validBody()).expect(409);
    });
});

describe('DELETE /api/slots/:slotId', () => {
    it('deletes the slot and responds 204', async () => {
        slotDaoMock.deleteSlot.mockResolvedValue();

        await request(app).delete(`/api/slots/${SLOT_ID}`).set('x-test-role', 'employee').expect(204);

        expect(slotDaoMock.deleteSlot).toHaveBeenCalledWith(SLOT_ID);
    });

    it('responds 409 if the slot has reservations', async () => {
        slotDaoMock.deleteSlot.mockRejectedValue(new SlotError('HAS_RESERVATIONS', 'Cannot delete a slot that has reservations'));

        const res = await request(app).delete(`/api/slots/${SLOT_ID}`).set('x-test-role', 'employee').expect(409);

        expect(res.body).toEqual({ error: 'Cannot delete a slot that has reservations' });
    });
});

describe('POST /api/slots/copy-week', () => {
    it('copies the week and responds 201', async () => {
        slotDaoMock.copyWeek.mockResolvedValue({ week_start: validCopyWeekBody.target_week_start, slots: validCopyWeekSlotsResponse.slots });

        const res = await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(validCopyWeekBody)
            .expect(201)

        expect(res.body).toEqual(validCopyWeekSlotsResponse);
        expect(slotDaoMock.copyWeek).toHaveBeenCalledWith({
            sourceWeekStart: validCopyWeekBody.source_week_start,
            targetWeekStart: validCopyWeekBody.target_week_start,
            includeMenu: true,
        });
    });

    it('does not include menus when include_menu is omitted', async () => {
        const body = {
            source_week_start: validCopyWeekBody.source_week_start,
            target_week_start: validCopyWeekBody.target_week_start,
        };
        slotDaoMock.copyWeek.mockResolvedValue({ week_start: body.target_week_start, slots: [] });

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(body)
            .expect(201);

        expect(slotDaoMock.copyWeek).toHaveBeenCalledWith({
            sourceWeekStart: body.source_week_start,
            targetWeekStart: body.target_week_start,
            includeMenu: false,
        });
    });

    it('responds 422 if the source week start is not a date', async () => {
        const invalidBody = { ...validCopyWeekBody, source_week_start: 'not-a-date' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if the target week start is not a date', async () => {
        const invalidBody = { ...validCopyWeekBody, target_week_start: 'not-a-date' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if the target week is not in the future', async () => {
        const invalidBody = { ...validCopyWeekBody, target_week_start: '2020-01-06' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if the source week start is not a Monday', async () => {
        const invalidBody = { ...validCopyWeekBody, source_week_start: '2030-07-02' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if the target week start is not a Monday', async () => {
        const invalidBody = { ...validCopyWeekBody, target_week_start: '2030-07-09' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if the source week is the same as the target week', async () => {
        const invalidBody = { ...validCopyWeekBody, target_week_start: validCopyWeekBody.source_week_start };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it('responds 422 if include_menu is not a boolean', async () => {
        const invalidBody = { ...validCopyWeekBody, include_menu: 'yes' };

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(invalidBody)
            .expect(422);
        expect(slotDaoMock.copyWeek).not.toHaveBeenCalled();
    });

    it.each([
        [422, 'the week to copy has no slots', 'SOURCE_WEEK_EMPTY'],
        [409, 'cannot replace the schedule of a week that has reservations', 'HAS_RESERVATIONS'],
        [409, 'the slot overlaps with an existing slot', 'SLOT_OVERLAP'],
        [409, 'the slots are being modified by someone else, please try again', 'CONCURRENT_UPDATE'],
    ])('responds %i if %s', async (status, message, code) => {
        slotDaoMock.copyWeek.mockRejectedValue(new SlotError(code, message));

        const res = await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(validCopyWeekBody)
            .expect(status);

        expect(res.body).toEqual({ error: message });
    });

    it('responds 500 on unexpected errors', async () => {
        slotDaoMock.copyWeek.mockRejectedValue(new Error('DB down'));

        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'employee')
            .send(validCopyWeekBody)
            .expect(500);
    });

    it('responds 401 if not logged in', async () => {
        await request(app).post('/api/slots/copy-week')
            .send(validCopyWeekBody)
            .expect(401);
    });

    it('responds 403 if logged in as hiker', async () => {
        await request(app).post('/api/slots/copy-week')
            .set('x-test-role', 'hiker')
            .send(validCopyWeekBody)
            .expect(403);
    });
});