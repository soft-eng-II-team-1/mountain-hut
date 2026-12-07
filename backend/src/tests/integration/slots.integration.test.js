import { jest } from '@jest/globals';
import crypto from 'node:crypto';

// The SMTP server is replaced (as in confirmation.integration.test.js): without this mock every
// booking would send a real email and wait for the SMTP server, making the tests slow and flaky
const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail: jest.fn(async () => ({ messageId: 'test-message-id' })) })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

// Must be imported AFTER the mock
const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { default: UserDAO } = await import('../../dao/UserDAO.js');
const { prisma } = await import('../../../prisma.client.ts');
const { weekBounds } = await import('../../services/hutTime.js');

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const CLEANUP_DAYS = 100;
const stamp = Date.now();

const employee = { email: `employee.slots.${stamp}@test.it`, password: 'employee123' };
const warden = { email: `warden.slots.${stamp}@test.it`, password: 'warden123' };
const hiker = { email: `hiker.slots.${stamp}@test.it`, password: 'password123' };
// Hiker created by the staff (MH-07): must change the generated password before using the system
const firstLoginHiker = { email: `first.login.slots.${stamp}@test.it`, password: 'generated123' };

// Slots cannot overlap with any other slot in the DB (seed included), so the test slots are on a
// day far in the future, different for each run. Everything in the test window is removed at the end
const BASE = Date.UTC(2090, 0, 1) + (stamp % 10000) * DAY;
const at = (day, hour, minute = 0) => new Date(BASE + day * DAY + (hour * 60 + minute) * 60 * 1000).toISOString();
const mondayInTestWeek = (weekOffset) => {
    const daysUntilMonday = (8 - new Date(BASE).getUTCDay()) % 7;
    return new Date(BASE + (daysUntilMonday + weekOffset * 7) * DAY).toISOString().slice(0, 10);
};
const weekAt = (weekStart, dayOffset, hour, minute = 0) => {
    const start = weekBounds(weekStart).start;
    return new Date(start.getTime() + dayOffset * DAY + hour * HOUR + minute * 60 * 1000).toISOString();
};

const tableIds = {};

const createTable = async (key, seats) => {
    const table = await prisma.table.create({
        data: { table_id: crypto.randomUUID(), number: `S-${stamp}-${key}`, seats },
    });
    tableIds[key] = table.table_id;
};

// Helper: returns an agent that keeps the session cookie of the given user
const loginAs = async (credentials) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send(credentials).expect(200);
    return agent;
};

// Helper: body of POST/PUT /api/slots
const slotBody = (start, end, tableKeys) => ({
    date_time_start: start,
    date_time_end: end,
    table_ids: tableKeys.map((key) => tableIds[key]),
});

const copyWeekBody = (source, target, includeMenu) => ({
    source_week_start: source,
    target_week_start: target,
    include_menu: includeMenu,
});

// Helper: table ids linked to a slot in the DB
const linkedTables = async (slotId) => {
    const rows = await prisma.slot_table.findMany({ where: { slot_id: slotId } });
    return rows.map((r) => r.table_id).sort();
};

beforeAll(async () => {
    const userDao = new UserDAO();
    await userDao.createUser({ name: 'Test', surname: 'Employee', ...employee, role: 'employee' });
    await userDao.createUser({ name: 'Test', surname: 'Warden', ...warden, role: 'warden' });
    await userDao.createUser({ name: 'Test', surname: 'Hiker', ...hiker });
    await userDao.createUser({ name: 'Test', surname: 'FirstLogin', ...firstLoginHiker, first_login: true });

    await createTable('A', 4);
    await createTable('B', 2);
    await createTable('C', 6);
    await createTable('D', 8);
});

afterAll(async () => {
    const testSlots = { date_time_start: { gte: new Date(BASE), lt: new Date(BASE + CLEANUP_DAYS * DAY) } };
    await prisma.reservation_table.deleteMany({ where: { reservation: { slot: testSlots } } });
    await prisma.reservation.deleteMany({ where: { slot: testSlots } });
    await prisma.slot_table.deleteMany({ where: { slot: testSlots } });
    await prisma.slot.deleteMany({ where: testSlots });
    await prisma.table.deleteMany({ where: { table_id: { in: Object.values(tableIds) } } });
    await prisma.user.deleteMany({ where: { email: { in: [employee.email, warden.email, hiker.email, firstLoginHiker.email] } } });
    await prisma.$disconnect();
});

describe('Slot management - authorization', () => {
    it('responds 401 if not logged in', async () => {
        await request(app).get('/api/slots').expect(401);
        await request(app).post('/api/slots').send(slotBody(at(0, 8), at(0, 9), ['A'])).expect(401);
    });

    it('responds 403 if logged in as hiker', async () => {
        const agent = await loginAs(hiker);

        await agent.get('/api/slots').expect(403);
        await agent.post('/api/slots').send(slotBody(at(0, 8), at(0, 9), ['A'])).expect(403);
    });

    it('lets the warden create a slot', async () => {
        const agent = await loginAs(warden);

        await agent.post('/api/slots').send(slotBody(at(9, 8), at(9, 9), ['A'])).expect(201);
    });
});

describe('POST /api/slots', () => {
    it('creates a slot with its tables and returns the total seats', async () => {
        const agent = await loginAs(employee);

        const res = await agent.post('/api/slots').send(slotBody(at(0, 12), at(0, 13), ['A', 'B'])).expect(201);

        expect(res.body).toMatchObject({
            date_time_start: at(0, 12),
            date_time_end: at(0, 13),
            total_seats: 6,
        });
        expect(res.body.tables.map((t) => t.table_id).sort()).toEqual([tableIds.A, tableIds.B].sort());
        expect(await linkedTables(res.body.slot_id)).toEqual([tableIds.A, tableIds.B].sort());
    });

    it('accepts a second slot of the same meal service right after the first one', async () => {
        // 12:00-13:00 already exists, 13:00-14:00 is adjacent
        const agent = await loginAs(employee);

        await agent.post('/api/slots').send(slotBody(at(0, 13), at(0, 14), ['A', 'B'])).expect(201);
    });

    it('accepts slots with any start time and duration', async () => {
        const agent = await loginAs(employee);

        await agent.post('/api/slots').send(slotBody(at(0, 10, 15), at(0, 10, 45), ['A'])).expect(201);
        await agent.post('/api/slots').send(slotBody(at(1, 6), at(1, 11, 30), ['A'])).expect(201);
    });

    it('allows a different set of tables at lunch and at dinner', async () => {
        const agent = await loginAs(employee);

        const dinner = await agent.post('/api/slots').send(slotBody(at(0, 19), at(0, 21), ['C', 'D'])).expect(201);

        expect(dinner.body.total_seats).toBe(14);
        expect(dinner.body.tables.map((t) => t.table_id).sort()).toEqual([tableIds.C, tableIds.D].sort());
    });

    it('reuses the table list of a previous slot', async () => {
        const agent = await loginAs(employee);
        const [previous] = (await agent.get(`/api/slots?from=${at(0, 19)}&to=${at(0, 21)}`).expect(200)).body;

        const res = await agent.post('/api/slots').send({
            date_time_start: at(2, 19),
            date_time_end: at(2, 21),
            table_ids: previous.tables.map((t) => t.table_id),
        }).expect(201);

        expect(res.body.tables).toEqual(previous.tables);
        expect(res.body.total_seats).toBe(previous.total_seats);
    });

    it('responds 409 if the slot overlaps an existing one', async () => {
        const agent = await loginAs(employee);

        const res = await agent.post('/api/slots').send(slotBody(at(0, 12, 30), at(0, 13, 30), ['A'])).expect(409);

        expect(res.body.error).toBe('The slot overlaps with an existing slot');
        expect(await prisma.slot.count({ where: { date_time_start: new Date(at(0, 12, 30)) } })).toBe(0);
    });

    it('responds 422 if a table does not exist', async () => {
        const agent = await loginAs(employee);

        await agent.post('/api/slots').send({
            date_time_start: at(3, 12),
            date_time_end: at(3, 13),
            table_ids: [tableIds.A, crypto.randomUUID()],
        }).expect(422);

        expect(await prisma.slot.count({ where: { date_time_start: new Date(at(3, 12)) } })).toBe(0);
    });

    it('responds 422 if the data is not valid', async () => {
        const agent = await loginAs(employee);

        // ends before it starts
        await agent.post('/api/slots').send(slotBody(at(3, 13), at(3, 12), ['A'])).expect(422);
        // starts in the past
        await agent.post('/api/slots').send(slotBody('2020-01-01T12:00:00Z', '2020-01-01T13:00:00Z', ['A'])).expect(422);
        // tables is not a list of ids
        await agent.post('/api/slots').send({ date_time_start: at(3, 12), date_time_end: at(3, 13), table_ids: 'A' }).expect(422);
    });
});

describe('GET /api/slots', () => {
    it('returns the slots of a period ordered by start time, with their tables', async () => {
        const agent = await loginAs(employee);

        const res = await agent.get(`/api/slots?from=${at(0, 0)}&to=${at(1, 0)}`).expect(200);

        expect(res.body.map((s) => s.date_time_start)).toEqual([at(0, 10, 15), at(0, 12), at(0, 13), at(0, 19)]);
        expect(res.body.map((s) => s.total_seats)).toEqual([4, 6, 6, 14]);
    });

    it('returns a single slot', async () => {
        const agent = await loginAs(employee);
        const [lunch] = (await agent.get(`/api/slots?from=${at(0, 12)}&to=${at(0, 13)}`).expect(200)).body;

        const res = await agent.get(`/api/slots/${lunch.slot_id}`).expect(200);

        expect(res.body).toEqual(lunch);
    });

    it('responds 404 if the slot does not exist', async () => {
        const agent = await loginAs(employee);
        await agent.get(`/api/slots/${crypto.randomUUID()}`).expect(404);
    });
});

describe('GET /api/slots/available', () => {
    let partiallyAvailableSlotId;

    beforeAll(async () => {
        const employeeAgent = await loginAs(employee);
        const fullyReserved = await employeeAgent.post('/api/slots')
            .send(slotBody(at(8, 12), at(8, 13), ['A'])).expect(201);
        const partiallyAvailable = await employeeAgent.post('/api/slots')
            .send(slotBody(at(8, 14), at(8, 15), ['C'])).expect(201);
        await employeeAgent.post('/api/slots')
            .send(slotBody(at(9, 12), at(9, 13), ['D'])).expect(201);

        partiallyAvailableSlotId = partiallyAvailable.body.slot_id;

        const hikerAgent = await loginAs(hiker);
        await hikerAgent.post(`/api/slots/${fullyReserved.body.slot_id}/reservations`)
            .send({ people: 4 }).expect(201);
        await hikerAgent.post(`/api/slots/${partiallyAvailableSlotId}/reservations`)
            .send({ people: 2 }).expect(201);
    });

    it('returns only slots in the requested period with enough unreserved seats', async () => {
        const res = await request(app)
            .get(`/api/slots/available?partySize=3&from=${at(8, 0)}&to=${at(9, 0)}`)
            .expect(200);

        expect(res.body).toEqual([{
            slot_id: partiallyAvailableSlotId,
            date_time_start: at(8, 14),
            date_time_end: at(8, 15),
            free_seats: 4,
        }]);
    });

    it('responds 422 if the party size is not a positive integer', async () => {
        await request(app)
            .get(`/api/slots/available?partySize=0&from=${at(8, 0)}&to=${at(9, 0)}`)
            .expect(422);
    });
});

// MH-11: anyone can see the meal times and the menu of a slot
describe('Meal details', () => {
    let staffView;

    beforeAll(async () => {
        const employeeAgent = await loginAs(employee);
        const created = await employeeAgent.post('/api/slots')
            .send(slotBody(at(10, 19), at(10, 21), ['B'])).expect(201);
        staffView = (await employeeAgent.put(`/api/slots/${created.body.slot_id}/menu`)
            .send({ menu: '- Polenta with mushrooms\n- Apple cake' }).expect(200)).body;
    });

    it('shows the meal times and the menu of a slot without logging in, and to hikers', async () => {
        const anonymous = await request(app).get(`/api/slots/${staffView.slot_id}`).expect(200);
        const hikerAgent = await loginAs(hiker);
        const asHiker = await hikerAgent.get(`/api/slots/${staffView.slot_id}`).expect(200);

        expect(anonymous.body).toMatchObject({
            date_time_start: at(10, 19),
            date_time_end: at(10, 21),
            menu: staffView.menu,
            menu_blocks: staffView.menu_blocks,
        });
        expect(anonymous.body.menu_blocks).not.toHaveLength(0);
        expect(asHiker.body).toEqual(anonymous.body);
        await request(app).get(`/api/slots/${crypto.randomUUID()}`).expect(404);
    });

    it('shows the menu in the available slots of a party', async () => {
        const res = await request(app)
            .get(`/api/slots/available?partySize=2&from=${at(10, 0)}&to=${at(11, 0)}`)
            .expect(200);

        expect(res.body).toEqual([{
            slot_id: staffView.slot_id,
            date_time_start: at(10, 19),
            date_time_end: at(10, 21),
            free_seats: 2,
            menu: staffView.menu,
            menu_blocks: staffView.menu_blocks,
        }]);
    });

    it('responds 403 to a user who has not changed the first-login password yet', async () => {
        const agent = await loginAs(firstLoginHiker);

        const res = await agent.get(`/api/slots/${staffView.slot_id}`).expect(403);

        expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    });
});

describe('PUT /api/slots/:slotId', () => {
    let slotId;

    beforeAll(async () => {
        const agent = await loginAs(employee);
        const res = await agent.post('/api/slots').send(slotBody(at(4, 12), at(4, 13), ['A'])).expect(201);
        slotId = res.body.slot_id;
    });

    it('changes the times and the whole list of tables', async () => {
        const agent = await loginAs(employee);

        const res = await agent.put(`/api/slots/${slotId}`).send(slotBody(at(4, 12, 30), at(4, 14), ['B', 'C'])).expect(200);

        expect(res.body).toMatchObject({ date_time_start: at(4, 12, 30), date_time_end: at(4, 14), total_seats: 8 });
        expect(await linkedTables(slotId)).toEqual([tableIds.B, tableIds.C].sort());
    });

    it('responds 409 if the new times overlap another slot', async () => {
        const agent = await loginAs(employee);
        await agent.post('/api/slots').send(slotBody(at(4, 19), at(4, 21), ['A'])).expect(201);

        await agent.put(`/api/slots/${slotId}`).send(slotBody(at(4, 20), at(4, 22), ['B', 'C'])).expect(409);

        const saved = await prisma.slot.findUnique({ where: { slot_id: slotId } });
        expect(saved.date_time_start.toISOString()).toBe(at(4, 12, 30));
    });

    it('responds 404 if the slot does not exist', async () => {
        const agent = await loginAs(employee);
        await agent.put(`/api/slots/${crypto.randomUUID()}`).send(slotBody(at(5, 12), at(5, 13), ['A'])).expect(404);
    });
});

// The capacity defined by the employee is the one used when hikers book
describe('Slot capacity and reservations', () => {
    let slotId;

    beforeAll(async () => {
        const agent = await loginAs(employee);
        const res = await agent.post('/api/slots').send(slotBody(at(6, 12), at(6, 13), ['B'])).expect(201);
        slotId = res.body.slot_id;
    });

    it('does not accept more customers than the seats of the slot', async () => {
        const agent = await loginAs(hiker);

        await agent.post(`/api/slots/${slotId}/reservations`).send({ people: 3 }).expect(400);
        await agent.post(`/api/slots/${slotId}/reservations`).send({ people: 2 }).expect(201);
    });

    it('responds 409 when removing a table that has reservations', async () => {
        const agent = await loginAs(employee);

        const res = await agent.put(`/api/slots/${slotId}`).send(slotBody(at(6, 12), at(6, 13), ['A'])).expect(409);

        expect(res.body.error).toBe('Cannot remove a table that has reservations in this slot');
        expect(await linkedTables(slotId)).toEqual([tableIds.B]);
    });

    it('lets the employee add tables to a slot that has reservations', async () => {
        const employeeAgent = await loginAs(employee);
        await employeeAgent.put(`/api/slots/${slotId}`).send(slotBody(at(6, 12), at(6, 13), ['B', 'A'])).expect(200);

        const hikerAgent = await loginAs(hiker);
        const res = await hikerAgent.get(`/api/slots/${slotId}/availability?partySize=4`).expect(200);

        expect(res.body.totalAvailableSeats).toBe(4);
    });

    it('responds 409 when deleting a slot that has reservations', async () => {
        const agent = await loginAs(employee);

        await agent.delete(`/api/slots/${slotId}`).expect(409);

        expect(await prisma.slot.count({ where: { slot_id: slotId } })).toBe(1);
    });

    it('responds 409 when changing the times of a slot that has reservations', async () => {
        const agent = await loginAs(employee);

        const res = await agent.put(`/api/slots/${slotId}`).send(slotBody(at(6, 19), at(6, 20), ['B', 'A'])).expect(409);

        expect(res.body.error).toBe('Cannot change the times of a slot that has reservations');
        const saved = await prisma.slot.findUnique({ where: { slot_id: slotId } });
        expect(saved.date_time_start.toISOString()).toBe(at(6, 12));
    });

    it('does not let the seats of a table go below the seats reserved on it', async () => {
        // Table B has 2 seats, all reserved in the slot
        const agent = await loginAs(employee);
        const number = `S-${stamp}-B`;

        const res = await agent.put(`/api/tables/${tableIds.B}`).send({ number, seats: 1 }).expect(409);

        expect(res.body.error).toBe('Cannot set fewer seats than the 2 already reserved on this table in a slot');
        expect((await prisma.table.findUnique({ where: { table_id: tableIds.B } })).seats).toBe(2);

        await agent.put(`/api/tables/${tableIds.B}`).send({ number, seats: 3 }).expect(200);
    });
});

describe('DELETE /api/slots/:slotId', () => {
    it('deletes a slot without reservations', async () => {
        const agent = await loginAs(employee);
        const created = await agent.post('/api/slots').send(slotBody(at(7, 12), at(7, 13), ['A', 'B'])).expect(201);
        const slotId = created.body.slot_id;

        await agent.delete(`/api/slots/${slotId}`).expect(204);

        await agent.get(`/api/slots/${slotId}`).expect(404);
        expect(await linkedTables(slotId)).toEqual([]);
    });

    it('responds 404 if the slot does not exist', async () => {
        const agent = await loginAs(employee);
        await agent.delete(`/api/slots/${crypto.randomUUID()}`).expect(404);
    });

    it('responds 422 if the slot id is not valid', async () => {
        const agent = await loginAs(employee);
        await agent.delete('/api/slots/not-a-uuid').expect(422);
    });
});

describe('POST /api/slots/copy-week', () => {
    it('copies all the slots of a week to another week', async () => {
        const agent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(2);
        const targetWeek = mondayInTestWeek(3);
        const sourceOne = await agent.post('/api/slots').send(slotBody(
            weekAt(sourceWeek, 0, 12),
            weekAt(sourceWeek, 0, 13),
            ['A', 'C'],
        )).expect(201);
        await prisma.slot.update({ where: { slot_id: sourceOne.body.slot_id }, data: { menu: 'Lunch menu' } });

        const sourceTwo = await agent.post('/api/slots').send(slotBody(
            weekAt(sourceWeek, 1, 18),
            weekAt(sourceWeek, 1, 19),
            ['D'],
        )).expect(201);
        await prisma.slot.update({ where: { slot_id: sourceTwo.body.slot_id }, data: { menu: 'Dinner menu' } });

        const oldTarget = await agent.post('/api/slots').send(slotBody(
            weekAt(targetWeek, 0, 12),
            weekAt(targetWeek, 0, 13),
            ['B'],
        )).expect(201);

        const res = await agent.post('/api/slots/copy-week')
            .send(copyWeekBody(sourceWeek, targetWeek, true))
            .expect(201);

        expect(res.body.week_start).toBe(targetWeek);
        expect(res.body.slots.map((slot) => slot.date_time_start)).toEqual([
            weekAt(targetWeek, 0, 12),
            weekAt(targetWeek, 1, 18),
        ]);
        expect(res.body.slots.map((slot) => slot.menu)).toEqual(['Lunch menu', 'Dinner menu']);
        expect(res.body.slots.map((slot) => slot.total_seats)).toEqual([10, 8]);
        expect(await linkedTables(res.body.slots[0].slot_id)).toEqual([tableIds.A, tableIds.C].sort());
        expect(await linkedTables(res.body.slots[1].slot_id)).toEqual([tableIds.D]);
        expect(await prisma.slot.findUnique({ where: { slot_id: oldTarget.body.slot_id } })).toBeNull();
    });

    it('does not copy the menu if include_menu is false', async () => {
        const agent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(4);
        const targetWeek = mondayInTestWeek(5);
        const source = await agent.post('/api/slots').send(slotBody(
            weekAt(sourceWeek, 0, 19),
            weekAt(sourceWeek, 0, 20),
            ['D'],
        )).expect(201);
        await prisma.slot.update({ where: { slot_id: source.body.slot_id }, data: { menu: 'Do not copy' } });

        const res = await agent.post('/api/slots/copy-week')
            .send(copyWeekBody(sourceWeek, targetWeek, false))
            .expect(201);

        expect(res.body.week_start).toBe(targetWeek);
        expect(res.body.slots).toHaveLength(1);
        expect(res.body.slots[0].date_time_start).toBe(weekAt(targetWeek, 0, 19));
        expect(res.body.slots[0].menu).toBeNull();
        expect(await prisma.slot.findUnique({ where: { slot_id: res.body.slots[0].slot_id } })).toMatchObject({ menu: null });
    });

    it('responds 422 if the source week is empty', async () => {
        const agent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(6);
        const targetWeek = mondayInTestWeek(7);

        const res = await agent.post('/api/slots/copy-week')
            .send(copyWeekBody(sourceWeek, targetWeek, false))
            .expect(422);

        expect(res.body.error).toBe('The week to copy has no slots');
    });

    it('responds 409 and preserves the target week if it has reservations', async () => {
        const employeeAgent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(8);
        const targetWeek = mondayInTestWeek(9);
        await employeeAgent.post('/api/slots').send(slotBody(
            weekAt(sourceWeek, 0, 12),
            weekAt(sourceWeek, 0, 13),
            ['A'],
        )).expect(201);
        const target = await employeeAgent.post('/api/slots').send(slotBody(
            weekAt(targetWeek, 0, 12),
            weekAt(targetWeek, 0, 13),
            ['B'],
        )).expect(201);

        const hikerAgent = await loginAs(hiker);
        await hikerAgent.post(`/api/slots/${target.body.slot_id}/reservations`).send({ people: 1 }).expect(201);

        const res = await employeeAgent.post('/api/slots/copy-week')
            .send(copyWeekBody(sourceWeek, targetWeek, false))
            .expect(409);

        expect(res.body.error).toBe('Cannot replace the schedule of a week that has reservations');
        expect(await prisma.slot.findUnique({ where: { slot_id: target.body.slot_id } })).not.toBeNull();
        expect(await linkedTables(target.body.slot_id)).toEqual([tableIds.B]);
    });

    it('responds 409 if a copied slot overlaps one outside the target week', async () => {
        const agent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(10);
        const targetWeek = mondayInTestWeek(11);
        const sourceBounds = weekBounds(sourceWeek);
        const targetBounds = weekBounds(targetWeek);
        await agent.post('/api/slots').send(slotBody(
            new Date(sourceBounds.end.getTime() - 30 * 60 * 1000).toISOString(),
            new Date(sourceBounds.end.getTime() + 90 * 60 * 1000).toISOString(),
            ['A'],
        )).expect(201);
        await agent.post('/api/slots').send(slotBody(
            new Date(targetBounds.end.getTime() + 30 * 60 * 1000).toISOString(),
            new Date(targetBounds.end.getTime() + 120 * 60 * 1000).toISOString(),
            ['B'],
        )).expect(201);

        const res = await agent.post('/api/slots/copy-week')
            .send(copyWeekBody(sourceWeek, targetWeek, false))
            .expect(409);

        expect(res.body.error).toBe('The slot overlaps with an existing slot');
    });

    it('responds 422 if the source week is not a date', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody('not-a-date', mondayInTestWeek(1), false);

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if the target week is not a date', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody(mondayInTestWeek(0), 'not-a-date', false);

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if the target week is not in the future', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody(mondayInTestWeek(0), '2020-07-06', false);

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if the source week does not start on a Monday', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody('2030-07-02', '2030-07-08', false); // Tuesday

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if the target week does not start on a Monday', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody('2030-07-01', '2030-07-10', false); // Wednesday

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if the source week is the same as the target week', async () => {
        const agent = await loginAs(employee);
        const sourceWeek = mondayInTestWeek(0);
        const body = copyWeekBody(sourceWeek, sourceWeek, false);

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 422 if include_menu is not a boolean', async () => {
        const agent = await loginAs(employee);
        const body = copyWeekBody(mondayInTestWeek(0), mondayInTestWeek(1), 'not-a-boolean');

        await agent.post('/api/slots/copy-week').send(body).expect(422);
    });

    it('responds 401 if not logged in', async () => {
        const body = copyWeekBody('2030-07-01', '2030-07-08', false);
        await request(app).post('/api/slots/copy-week').send(body).expect(401);
    });

    it('responds 403 if logged in as hiker', async () => {
        const agent = await loginAs(hiker);
        const body = copyWeekBody('2030-07-01', '2030-07-08', false);

        await agent.post('/api/slots/copy-week').send(body).expect(403);
    });
});