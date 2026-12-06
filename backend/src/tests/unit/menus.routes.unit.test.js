import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

// SlotDAO mock: the router creates its DAO with "new SlotDAO()", which returns this object
const slotDaoMock = {
    getSlotById: jest.fn(),
    setMenu: jest.fn(),
    deleteMenu: jest.fn(),
    getPreviousMenus: jest.fn(),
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

// menuFormatter is not mocked: it is pure, so the real validation and formatting are used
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

const SLOT_ID = '11111111-1111-4111-8111-111111111111';
const MENU = '**Today**\n- Starters\n  - _Soup_ with bread';

const slotWithMenu = {
    slot_id: SLOT_ID,
    date_time_start: '2030-07-01T12:00:00.000Z',
    date_time_end: '2030-07-01T13:00:00.000Z',
    tables: [],
    total_seats: 0,
    menu: MENU,
    menu_blocks: [],
};

beforeEach(() => {
    jest.resetAllMocks();
});

describe('Menu routes - authorization', () => {
    it('responds 401 if not logged in', async () => {
        await request(app).put(`/api/slots/${SLOT_ID}/menu`).send({ menu: MENU }).expect(401);
        await request(app).delete(`/api/slots/${SLOT_ID}/menu`).expect(401);
        await request(app).get('/api/slots/menus').expect(401);
        await request(app).post('/api/slots/menus/preview').send({ menu: MENU }).expect(401);

        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
        expect(slotDaoMock.deleteMenu).not.toHaveBeenCalled();
        expect(slotDaoMock.getPreviousMenus).not.toHaveBeenCalled();
    });

    it('responds 403 if logged in as hiker', async () => {
        await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'hiker').send({ menu: MENU }).expect(403);
        await request(app).delete(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'hiker').expect(403);
        await request(app).get('/api/slots/menus').set('x-test-role', 'hiker').expect(403);
        await request(app).post('/api/slots/menus/preview').set('x-test-role', 'hiker').send({ menu: MENU }).expect(403);

        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
        expect(slotDaoMock.deleteMenu).not.toHaveBeenCalled();
        expect(slotDaoMock.getPreviousMenus).not.toHaveBeenCalled();
    });

    it('lets the warden manage the menus too', async () => {
        slotDaoMock.setMenu.mockResolvedValue(slotWithMenu);

        await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'warden').send({ menu: MENU }).expect(200);
    });
});

describe('GET /api/slots/menus', () => {
    const previousMenus = [{ menu: 'Soup', menu_blocks: [], last_used_at: '2030-06-30T12:00:00.000Z', used_in_slots: 2 }];

    it('returns the menus already used', async () => {
        slotDaoMock.getPreviousMenus.mockResolvedValue(previousMenus);

        const res = await request(app).get('/api/slots/menus').set('x-test-role', 'employee').expect(200);

        expect(res.body).toEqual(previousMenus);
        expect(slotDaoMock.getPreviousMenus).toHaveBeenCalledWith({ search: undefined, limit: undefined });
    });

    it('is not handled as GET /api/slots/:slotId', async () => {
        slotDaoMock.getPreviousMenus.mockResolvedValue([]);

        await request(app).get('/api/slots/menus').set('x-test-role', 'employee').expect(200);

        expect(slotDaoMock.getSlotById).not.toHaveBeenCalled();
    });

    it('passes the trimmed search text and the limit as a number', async () => {
        slotDaoMock.getPreviousMenus.mockResolvedValue([]);

        await request(app).get('/api/slots/menus?q=%20soup%20&limit=5').set('x-test-role', 'employee').expect(200);

        expect(slotDaoMock.getPreviousMenus).toHaveBeenCalledWith({ search: 'soup', limit: 5 });
    });

    it('ignores a blank search text', async () => {
        slotDaoMock.getPreviousMenus.mockResolvedValue([]);

        await request(app).get('/api/slots/menus?q=%20%20').set('x-test-role', 'employee').expect(200);

        expect(slotDaoMock.getPreviousMenus).toHaveBeenCalledWith({ search: undefined, limit: undefined });
    });

    it.each(['0', '101', 'abc', '2.5'])('responds 422 if limit is %s', async (limit) => {
        const res = await request(app).get(`/api/slots/menus?limit=${limit}`).set('x-test-role', 'employee').expect(422);

        expect(res.body.error).toContain('limit must be an integer between 1 and 100');
        expect(slotDaoMock.getPreviousMenus).not.toHaveBeenCalled();
    });

    it('accepts the limits 1 and 100', async () => {
        slotDaoMock.getPreviousMenus.mockResolvedValue([]);

        await request(app).get('/api/slots/menus?limit=1').set('x-test-role', 'employee').expect(200);
        await request(app).get('/api/slots/menus?limit=100').set('x-test-role', 'employee').expect(200);
    });

    it('responds 500 if the database fails', async () => {
        slotDaoMock.getPreviousMenus.mockRejectedValue(new Error('DB down'));

        const res = await request(app).get('/api/slots/menus').set('x-test-role', 'employee').expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});

describe('POST /api/slots/menus/preview', () => {
    it('returns the normalized menu and its blocks without saving it', async () => {
        const res = await request(app).post('/api/slots/menus/preview').set('x-test-role', 'employee')
            .send({ menu: '**Soup**   \r\n\r\n\r\n- Bread\n' })
            .expect(200);

        expect(res.body).toEqual({
            menu: '**Soup**\n\n- Bread',
            menu_blocks: [
                { type: 'paragraph', content: [{ type: 'bold', content: [{ type: 'text', text: 'Soup' }] }] },
                { type: 'list', items: [{ content: [{ type: 'text', text: 'Bread' }], children: [] }] },
            ],
        });
        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 if the menu is missing or not a string', async () => {
        const missing = await request(app).post('/api/slots/menus/preview').set('x-test-role', 'employee').send({}).expect(422);
        const number = await request(app).post('/api/slots/menus/preview').set('x-test-role', 'employee').send({ menu: 42 }).expect(422);

        expect(missing.body.error).toContain('menu must be a string');
        expect(number.body.error).toContain('menu must be a string');
    });

    it('responds 422 if the menu is blank', async () => {
        const res = await request(app).post('/api/slots/menus/preview').set('x-test-role', 'employee')
            .send({ menu: '   \n  ' }).expect(422);

        expect(res.body.error).toContain('The menu cannot be empty');
    });
});

describe('PUT /api/slots/:slotId/menu', () => {
    it('sets the menu of the slot and responds 200', async () => {
        slotDaoMock.setMenu.mockResolvedValue(slotWithMenu);

        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: MENU }).expect(200);

        expect(res.body).toEqual(slotWithMenu);
        expect(slotDaoMock.setMenu).toHaveBeenCalledWith(SLOT_ID, MENU);
    });

    it('responds 422 if the slot id is not a UUID', async () => {
        await request(app).put('/api/slots/abc/menu').set('x-test-role', 'employee').send({ menu: MENU }).expect(422);

        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 if the menu is empty', async () => {
        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: '' }).expect(422);

        expect(res.body.error).toContain('The menu cannot be empty');
        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 if the menu is not a string', async () => {
        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: ['Soup'] }).expect(422);

        expect(res.body.error).toContain('menu must be a string');
        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 if the menu is too long', async () => {
        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: 'a'.repeat(5001) }).expect(422);

        expect(res.body.error).toContain('The menu cannot be longer than 5000 characters');
        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 if the lists are nested too deep', async () => {
        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: '- a\n  - b\n    - c\n      - d' }).expect(422);

        expect(res.body.error).toContain('Line 4: lists can be nested at most 2 levels deep');
        expect(slotDaoMock.setMenu).not.toHaveBeenCalled();
    });

    it('responds 422 with all the problems of the menu', async () => {
        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: '  - a\n- b\n      - c' }).expect(422);

        expect(res.body.error).toContain('Line 1: a sub item must follow an item of the level above; Line 3: lists can be nested at most 2 levels deep');
    });

    it('responds 404 if the slot does not exist', async () => {
        slotDaoMock.setMenu.mockRejectedValue(new SlotError('SLOT_NOT_FOUND', 'Slot not found'));

        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: MENU }).expect(404);

        expect(res.body).toEqual({ error: 'Slot not found' });
    });

    it('responds 409 if the slot has already started', async () => {
        slotDaoMock.setMenu.mockRejectedValue(
            new SlotError('SLOT_STARTED', 'The menu of a slot that has already started cannot be changed'),
        );

        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: MENU }).expect(409);

        expect(res.body).toEqual({ error: 'The menu of a slot that has already started cannot be changed' });
    });

    it('responds 409 if the slot is being modified concurrently', async () => {
        slotDaoMock.setMenu.mockRejectedValue(
            new SlotError('CONCURRENT_UPDATE', 'The slots are being modified by someone else, please try again'),
        );

        await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee').send({ menu: MENU }).expect(409);
    });

    it('responds 500 on unexpected errors', async () => {
        slotDaoMock.setMenu.mockRejectedValue(new Error('DB down'));

        const res = await request(app).put(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee')
            .send({ menu: MENU }).expect(500);

        expect(res.body).toEqual({ error: 'Internal server error' });
    });
});

describe('DELETE /api/slots/:slotId/menu', () => {
    it('removes the menu and responds 204', async () => {
        slotDaoMock.deleteMenu.mockResolvedValue();

        await request(app).delete(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee').expect(204);

        expect(slotDaoMock.deleteMenu).toHaveBeenCalledWith(SLOT_ID);
    });

    it('responds 422 if the slot id is not a UUID', async () => {
        await request(app).delete('/api/slots/abc/menu').set('x-test-role', 'employee').expect(422);

        expect(slotDaoMock.deleteMenu).not.toHaveBeenCalled();
    });

    it('responds 404 if the slot does not exist', async () => {
        slotDaoMock.deleteMenu.mockRejectedValue(new SlotError('SLOT_NOT_FOUND', 'Slot not found'));

        await request(app).delete(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee').expect(404);
    });

    it('responds 409 if the slot is in the past', async () => {
        slotDaoMock.deleteMenu.mockRejectedValue(
            new SlotError('SLOT_STARTED', 'The menu of a slot that has already started cannot be changed'),
        );

        const res = await request(app).delete(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee').expect(409);

        expect(res.body).toEqual({ error: 'The menu of a slot that has already started cannot be changed' });
    });

    it('responds 500 on unexpected errors', async () => {
        slotDaoMock.deleteMenu.mockRejectedValue(new Error('DB down'));

        await request(app).delete(`/api/slots/${SLOT_ID}/menu`).set('x-test-role', 'employee').expect(500);
    });
});