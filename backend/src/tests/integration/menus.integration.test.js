// MH-10: real HTTP requests, authentication and PostgreSQL; only email delivery is mocked.
// Set DATABASE_URL to a dedicated test database before running, as for the other integration suites.
import { jest } from '@jest/globals';
import crypto from 'node:crypto';

const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail: jest.fn(async () => ({ messageId: 'test-message-id' })) })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

// Import the app after registering the email mock, following the other integration suites.
const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { default: UserDAO } = await import('../../dao/UserDAO.js');
const { prisma } = await import('../../../prisma.client.ts');

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const runId = crypto.randomUUID();
const users = {};
const slotIds = [];

const FORMATTED_MENU = '**Lunch**\n\n_Soup_\n\n- Main\n  - Vegetables';
// Explicit expectations ensure the test does not use the production parser to check itself.
const MENU_BLOCKS = [
    { type: 'paragraph', content: [{ type: 'bold', content: [{ type: 'text', text: 'Lunch' }] }] },
    { type: 'paragraph', content: [{ type: 'italic', content: [{ type: 'text', text: 'Soup' }] }] },
    {
        type: 'list',
        items: [{
            content: [{ type: 'text', text: 'Main' }],
            children: [{ content: [{ type: 'text', text: 'Vegetables' }], children: [] }],
        }],
    },
];

const loginAs = async (role) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send(users[role]).expect(200);
    return agent;
};

// Seed slots directly so past/in-progress fixtures do not depend on slot-creation validation.
const createSlot = async ({ startsIn = 7 * DAY, menu = null } = {}) => {
    const start = new Date(Date.now() + startsIn);
    const slot = await prisma.slot.create({
        data: {
            slot_id: crypto.randomUUID(),
            date_time_start: start,
            date_time_end: new Date(start.getTime() + 2 * HOUR),
            menu,
        },
    });
    slotIds.push(slot.slot_id);
    return slot;
};

const savedSlot = (slotId) => prisma.slot.findUnique({ where: { slot_id: slotId } });

beforeAll(async () => {
    const userDao = new UserDAO();
    for (const role of ['employee', 'warden', 'hiker']) {
        const credentials = { email: `${role}.menus.${runId}@test.it`, password: 'password123' };
        await userDao.createUser({ name: 'Test', surname: role, ...credentials, role });
        users[role] = credentials;
    }
});

// Each test owns its slots; no test relies on a previous test's data or execution order.
afterEach(async () => {
    await prisma.slot.deleteMany({ where: { slot_id: { in: slotIds } } });
    slotIds.length = 0;
});

afterAll(async () => {
    try {
        await prisma.user.deleteMany({
            where: { email: { in: Object.values(users).map((user) => user.email) } },
        });
    } finally {
        await prisma.$disconnect();
    }
});

describe('MH-10 - define, modify and preview menus', () => {
    it('defines a future menu and retrieves it through the slot endpoint', async () => {
        const slot = await createSlot();
        const agent = await loginAs('employee');

        const response = await agent.put(`/api/slots/${slot.slot_id}/menu`)
            .send({ menu: 'Soup, polenta and cake' }).expect(200);

        expect(response.body.menu).toBe('Soup, polenta and cake');
        expect((await savedSlot(slot.slot_id)).menu).toBe('Soup, polenta and cake');
        const retrieved = await agent.get(`/api/slots/${slot.slot_id}`).expect(200);
        expect(retrieved.body.menu).toBe('Soup, polenta and cake');
    });

    it('replaces an existing future menu without changing the slot times', async () => {
        const slot = await createSlot({ menu: 'Old menu' });
        const agent = await loginAs('employee');

        const response = await agent.put(`/api/slots/${slot.slot_id}/menu`)
            .send({ menu: 'New menu' }).expect(200);

        expect(response.body.menu).toBe('New menu');
        expect(await savedSlot(slot.slot_id)).toMatchObject({
            menu: 'New menu',
            date_time_start: slot.date_time_start,
            date_time_end: slot.date_time_end,
        });
    });

    it('preserves bold, italic, lists and nested lists when saving and retrieving a menu', async () => {
        const slot = await createSlot();
        const agent = await loginAs('employee');

        const response = await agent.put(`/api/slots/${slot.slot_id}/menu`)
            .send({ menu: FORMATTED_MENU }).expect(200);

        expect(response.body).toMatchObject({ menu: FORMATTED_MENU, menu_blocks: MENU_BLOCKS });
        expect((await savedSlot(slot.slot_id)).menu).toBe(FORMATTED_MENU);
        const retrieved = await agent.get(`/api/slots/${slot.slot_id}`).expect(200);
        expect(retrieved.body).toMatchObject({ menu: FORMATTED_MENU, menu_blocks: MENU_BLOCKS });
    });

    it('previews normalized menu text and formatting without changing saved menus', async () => {
        const slot = await createSlot({ menu: 'Keep this menu' });
        const agent = await loginAs('employee');
        const before = await prisma.slot.findMany({ orderBy: { slot_id: 'asc' } });

        const response = await agent.post('/api/slots/menus/preview')
            .send({ menu: FORMATTED_MENU.replaceAll('\n', '\r\n') + '\r\n' }).expect(200);

        expect(response.body).toEqual({ menu: FORMATTED_MENU, menu_blocks: MENU_BLOCKS });
        expect(await prisma.slot.findMany({ orderBy: { slot_id: 'asc' } })).toEqual(before);
        expect((await savedSlot(slot.slot_id)).menu).toBe('Keep this menu');
    });
});

describe('MH-10 - previous menus and independent copies', () => {
    it('retrieves distinct previous menus, including past slots, with their usage counts', async () => {
        const pastMenu = `${runId} Soup`;
        const futureMenu = `${runId} Polenta`;
        const past = await createSlot({ startsIn: -2 * DAY, menu: pastMenu });
        const future = await createSlot({ menu: futureMenu });
        await createSlot({ startsIn: 3 * DAY, menu: futureMenu });
        await createSlot();
        const agent = await loginAs('employee');

        // A unique search marker keeps this assertion independent of other suites' menus.
        const response = await agent.get('/api/slots/menus').query({ q: runId }).expect(200);

        expect(response.body).toEqual([
            {
                menu: futureMenu,
                menu_blocks: [{ type: 'paragraph', content: [{ type: 'text', text: futureMenu }] }],
                used_in_slots: 2,
                last_used_at: future.date_time_start.toISOString(),
            },
            {
                menu: pastMenu,
                menu_blocks: [{ type: 'paragraph', content: [{ type: 'text', text: pastMenu }] }],
                used_in_slots: 1,
                last_used_at: past.date_time_start.toISOString(),
            },
        ]);
    });

    it('reuses a previous menu and modifies only the intended future slot', async () => {
        const original = `${runId} Soup and bread`;
        const source = await createSlot({ startsIn: -2 * DAY, menu: original });
        const other = await createSlot({ menu: original });
        const target = await createSlot({ startsIn: 8 * DAY });
        const agent = await loginAs('employee');
        const previous = await agent.get('/api/slots/menus').query({ q: runId }).expect(200);

        await agent.put(`/api/slots/${target.slot_id}/menu`)
            .send({ menu: previous.body[0].menu }).expect(200);
        expect((await savedSlot(target.slot_id)).menu).toBe(original);

        await agent.put(`/api/slots/${target.slot_id}/menu`)
            .send({ menu: `${original} and cake` }).expect(200);

        expect((await savedSlot(target.slot_id)).menu).toBe(`${original} and cake`);
        expect((await savedSlot(source.slot_id)).menu).toBe(original);
        expect((await savedSlot(other.slot_id)).menu).toBe(original);
    });
});

describe('MH-10 - deletion and historical menus', () => {
    it('deletes only the future slot menu, keeping the slot and other copies', async () => {
        const target = await createSlot({ menu: 'Soup' });
        const other = await createSlot({ startsIn: 8 * DAY, menu: 'Soup' });
        const agent = await loginAs('employee');

        await agent.delete(`/api/slots/${target.slot_id}/menu`).expect(204);

        expect(await savedSlot(target.slot_id)).toMatchObject({ slot_id: target.slot_id, menu: null });
        expect((await savedSlot(other.slot_id)).menu).toBe('Soup');
        const retrieved = await agent.get(`/api/slots/${target.slot_id}`).expect(200);
        expect(retrieved.body).toMatchObject({ menu: null, menu_blocks: [] });
    });

    it.each([
        ['in progress', -HOUR],
        ['completed', -2 * DAY],
    ])('prevents menu modification and deletion when the slot is %s', async (_, startsIn) => {
        const slot = await createSlot({ startsIn, menu: 'Historical menu' });
        const agent = await loginAs('employee');

        await agent.put(`/api/slots/${slot.slot_id}/menu`).send({ menu: 'Changed menu' }).expect(409);
        expect((await savedSlot(slot.slot_id)).menu).toBe('Historical menu');

        await agent.delete(`/api/slots/${slot.slot_id}/menu`).expect(409);
        expect((await savedSlot(slot.slot_id)).menu).toBe('Historical menu');
    });

    it('does not let a past slot be moved to the future to unlock its menu', async () => {
        const slot = await createSlot({ startsIn: -2 * DAY, menu: 'Historical menu' });
        const agent = await loginAs('employee');
        const start = new Date(Date.now() + 30 * DAY);
        const end = new Date(start.getTime() + 2 * HOUR);

        await agent.put(`/api/slots/${slot.slot_id}`)
            .send({ date_time_start: start.toISOString(), date_time_end: end.toISOString(), table_ids: [] })
            .expect(409);
        expect((await savedSlot(slot.slot_id)).date_time_start).toEqual(slot.date_time_start);

        await agent.put(`/api/slots/${slot.slot_id}/menu`).send({ menu: 'Changed menu' }).expect(409);
        expect((await savedSlot(slot.slot_id)).menu).toBe('Historical menu');
    });
});

describe('MH-10 - authentication and authorization', () => {
    it.each([
        ['anonymous', 401],
        ['hiker', 403],
    ])('rejects menu management by an %s user', async (role, status) => {
        const slot = await createSlot({ menu: 'Keep this menu' });
        const agent = role === 'anonymous' ? request(app) : await loginAs(role);

        await agent.put(`/api/slots/${slot.slot_id}/menu`).send({ menu: 'Changed menu' }).expect(status);
        await agent.delete(`/api/slots/${slot.slot_id}/menu`).expect(status);
        await agent.get('/api/slots/menus').expect(status);
        await agent.post('/api/slots/menus/preview').send({ menu: 'Preview menu' }).expect(status);

        expect((await savedSlot(slot.slot_id)).menu).toBe('Keep this menu');
    });

    it('allows a warden to define a menu too', async () => {
        const slot = await createSlot();
        const agent = await loginAs('warden');

        await agent.put(`/api/slots/${slot.slot_id}/menu`).send({ menu: 'Warden menu' }).expect(200);

        expect((await savedSlot(slot.slot_id)).menu).toBe('Warden menu');
    });
});
