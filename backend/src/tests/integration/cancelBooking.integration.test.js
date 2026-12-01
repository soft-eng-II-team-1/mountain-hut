import { jest } from '@jest/globals';
import crypto from 'node:crypto';

const sendMail = jest.fn();
const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

// Must be imported AFTER the mock
const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { prisma } = await import('../../../prisma.client.ts');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const stamp = Date.now();
const PASSWORD = 'password123';

const users = {};
const tableIds = {};
const slotIds = {};

const createUser = async (key, role) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex'); // same as UserDAO
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(), role, name: 'Test', surname: key,
            email: `${key}.${stamp}@test.it`.toLowerCase(), hash, salt,
        },
    });
};

const createTable = async (key, seats) => {
    const table = await prisma.table.create({
        data: { table_id: crypto.randomUUID(), number: `MH08-${stamp}-${key}`, seats },
    });
    tableIds[key] = table.table_id;
};

const createSlot = async (key, startsIn, tableKeys) => {
    const start = new Date(Date.now() + startsIn);
    const slot = await prisma.slot.create({
        data: { slot_id: crypto.randomUUID(), date_time_start: start, date_time_end: new Date(start.getTime() + HOUR) },
    });
    for (const tableKey of tableKeys) {
        await prisma.slot_table.create({
            data: { id: crypto.randomUUID(), slot_id: slot.slot_id, table_id: tableIds[tableKey] },
        });
    }
    slotIds[key] = slot.slot_id;
};

// Returns an agent that keeps the session cookie of the given user
const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

// Books through the API, returns the id of the reservation
const book = async (agent, slotKey, people, requirements = null) => {
    const res = await agent.post(`/api/slots/${slotIds[slotKey]}/reservations`).send({ people, requirements }).expect(201);
    return res.body.reservation_id;
};

// Saves a reservation directly in the DB, the slots that cannot be booked through the API any more
const insertReservation = async (slotKey, tableKey, owner) => {
    const { reservation_id } = await prisma.reservation.create({
        data: {
            reservation_id: crypto.randomUUID(), slot_id: slotIds[slotKey], people: 2, ...owner,
            reservation_table: {
                create: [{ id: crypto.randomUUID(), table_id: tableIds[tableKey], seats_reserved: 2 }],
            },
        },
    });
    return reservation_id;
};

const cancel = (agent, reservationId) => agent.delete(`/api/reservations/${reservationId}`);

const saved = (reservationId) => prisma.reservation.findUnique({ where: { reservation_id: reservationId } });
const countTables = (reservationId) => prisma.reservation_table.count({ where: { reservation_id: reservationId } });
const countRequirements = (reservationId) => prisma.reservation_requirement.count({ where: { reservation_id: reservationId } });

// The reservation and its tables are still in the DB
const expectNotCancelled = async (reservationId) => {
    expect(await saved(reservationId)).not.toBeNull();
    expect(await countTables(reservationId)).toBeGreaterThan(0);
};

const removeTestReservations = async () => {
    const ids = Object.values(slotIds);
    await prisma.reservation_table.deleteMany({ where: { reservation: { slot_id: { in: ids } } } });
    await prisma.reservation.deleteMany({ where: { slot_id: { in: ids } } });
};

let anna;
let bruno;
let employee;
let warden;

beforeAll(async () => {
    await createUser('anna', 'hiker');
    await createUser('bruno', 'hiker');
    await createUser('employee', 'employee');
    await createUser('warden', 'warden');

    await createTable('A', 4);
    await createTable('B', 6);

    await createSlot('main', 5 * DAY, ['A', 'B']);   // 10 seats
    await createSlot('other', 6 * DAY, ['A', 'B']);
    await createSlot('tomorrow', DAY, ['A']);        // less than 48 hours: can be cancelled but not changed
    await createSlot('soon', 10 * MINUTE, ['A']);    // less than 2 hours: can be cancelled but not booked
    await createSlot('started', -10 * MINUTE, ['A']);
    await createSlot('past', -3 * DAY, ['A']);

    anna = await loginAs('anna');
    bruno = await loginAs('bruno');
    employee = await loginAs('employee');
    warden = await loginAs('warden');
});

// Every test starts with empty slots
beforeEach(async () => {
    await removeTestReservations();
    sendMail.mockReset();
    sendMail.mockResolvedValue({ messageId: 'test-message-id' });
});

afterAll(async () => {
    await removeTestReservations();
    const ids = Object.values(slotIds);
    await prisma.slot_table.deleteMany({ where: { slot_id: { in: ids } } });
    await prisma.slot.deleteMany({ where: { slot_id: { in: ids } } });
    await prisma.table.deleteMany({ where: { table_id: { in: Object.values(tableIds) } } });
    await prisma.user.deleteMany({ where: { user_id: { in: Object.values(users).map((u) => u.user_id) } } });
    await prisma.$disconnect();
});

describe('DELETE /api/reservations/:reservationId - cancellation', () => {
    it('deletes the reservation with its tables and requirements', async () => {
        const id = await book(anna, 'main', 8, [
            { allergies: true, description: 'Peanuts' },
            { allergies: false, description: 'One vegetarian' },
        ]);
        expect(await countTables(id)).toBe(2);
        expect(await countRequirements(id)).toBe(2);

        const res = await cancel(anna, id).expect(200);

        expect(res.body).toEqual({ message: 'Reservation deleted successfully' });
        expect(await saved(id)).toBeNull();
        expect(await countTables(id)).toBe(0);
        expect(await countRequirements(id)).toBe(0);
    });

    it('keeps the slot and its tables', async () => {
        const id = await book(anna, 'main', 3);

        await cancel(anna, id).expect(200);

        expect(await prisma.slot.findUnique({ where: { slot_id: slotIds.main } })).not.toBeNull();
        expect(await prisma.slot_table.count({ where: { slot_id: slotIds.main } })).toBe(2);
    });

    it('makes the places available to other guests', async () => {
        const id = await book(anna, 'main', 10); // the slot is full
        await bruno.post(`/api/slots/${slotIds.main}/reservations`).send({ people: 1 }).expect(400);

        await cancel(anna, id).expect(200);

        const res = await bruno.get(`/api/slots/${slotIds.main}/availability`).query({ partySize: 10 }).expect(200);
        expect(res.body).toMatchObject({ available: true, totalAvailableSeats: 10 });
        await book(bruno, 'main', 10);
    });

    it('lets the same hiker book the slot again', async () => {
        const id = await book(anna, 'main', 3);

        await cancel(anna, id).expect(200);

        const newId = await book(anna, 'main', 5);
        expect(newId).not.toBe(id);
    });

    it('removes the reservation from the active ones and from the details', async () => {
        const id = await book(anna, 'main', 3);

        await cancel(anna, id).expect(200);

        const res = await anna.get('/api/reservations/user/active').expect(200);
        expect(res.body.map((r) => r.reservation_id)).not.toContain(id);
        await anna.get(`/api/reservations/${id}`).expect(404);
    });

    it('does not touch the other reservations of the hiker nor those of other hikers', async () => {
        const id = await book(anna, 'main', 3);
        const otherSlotId = await book(anna, 'other', 2);
        const brunoId = await book(bruno, 'main', 4, [{ allergies: true, description: 'Gluten' }]);

        await cancel(anna, id).expect(200);

        await expectNotCancelled(otherSlotId);
        await expectNotCancelled(brunoId);
        expect(await countRequirements(brunoId)).toBe(1);
    });

    it('responds 404 if the reservation has already been cancelled', async () => {
        const id = await book(anna, 'main', 3);
        await cancel(anna, id).expect(200);

        const res = await cancel(anna, id).expect(404);

        expect(res.body).toEqual({ error: 'Reservation not found' });
    });
});

describe('DELETE /api/reservations/:reservationId - time', () => {
    it('cancels a reservation less than 48 hours before the slot starts', async () => {
        const id = await book(anna, 'tomorrow', 2);

        await cancel(anna, id).expect(200);

        expect(await saved(id)).toBeNull();
    });

    it('cancels a reservation less than 2 hours before the slot starts', async () => {
        const id = await insertReservation('soon', 'A', { user_id: users.anna.user_id });

        await cancel(anna, id).expect(200);

        expect(await saved(id)).toBeNull();
    });

    it.each(['started', 'past'])('responds 400 and keeps the reservation if the slot is %s', async (slotKey) => {
        const id = await insertReservation(slotKey, 'A', { user_id: users.anna.user_id });

        const res = await cancel(anna, id).expect(400);

        expect(res.body).toEqual({ error: 'Cannot delete a reservation already started or in the past' });
        await expectNotCancelled(id);
    });
});

describe('DELETE /api/reservations/:reservationId - ownership and validation', () => {
    it('responds 404 and keeps the reservation if it belongs to another hiker', async () => {
        const id = await book(bruno, 'main', 3);

        const res = await cancel(anna, id).expect(404);

        expect(res.body).toEqual({ error: 'Reservation not found' });
        await expectNotCancelled(id);
    });

    it('responds 404 and keeps the reservation if it is of a temporary contact (MH-07)', async () => {
        const id = await insertReservation('main', 'A', { temporary_name: 'Mario Rossi' });

        await cancel(anna, id).expect(404);

        await expectNotCancelled(id);
    });

    it('lets the hiker cancel a reservation made for them by an employee (MH-07)', async () => {
        const res = await employee.post(`/api/slots/${slotIds.main}/reservations/for-hiker`)
            .send({ people: 2, user_id: users.anna.user_id }).expect(201);
        const id = res.body.reservation_id;

        await cancel(anna, id).expect(200);

        expect(await saved(id)).toBeNull();
    });

    it('responds 404 if the reservation does not exist', async () => {
        await cancel(anna, crypto.randomUUID()).expect(404);
    });

    it('responds 422 if the id is not a valid UUID', async () => {
        const res = await cancel(anna, 'abc').expect(422);

        expect(res.body.error).toContain('reservationId must be a valid UUID');
    });
});

describe('DELETE /api/reservations/:reservationId - authorization', () => {
    it('responds 401 and keeps the reservation if not logged in', async () => {
        const id = await book(anna, 'main', 3);

        await cancel(request(app), id).expect(401);

        await expectNotCancelled(id);
    });

    it('responds 403 and keeps the reservation if logged in as employee or warden', async () => {
        const id = await book(anna, 'main', 3);

        await cancel(employee, id).expect(403);
        await cancel(warden, id).expect(403);

        await expectNotCancelled(id);
    });

    it('responds 401 after the logout', async () => {
        const id = await book(anna, 'main', 3);
        const agent = await loginAs('anna');
        await agent.post('/api/auth/logout');

        await cancel(agent, id).expect(401);

        await expectNotCancelled(id);
    });
});

describe('DELETE /api/reservations/:reservationId - concurrency', () => {
    it('cancels the reservation only once when the same request is sent twice at the same time', async () => {
        const id = await book(anna, 'main', 3);

        const results = await Promise.all([cancel(anna, id), cancel(anna, id)]);

        // Only one request succeeds; the status of the other one is not checked here
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(await saved(id)).toBeNull();
        expect(await countTables(id)).toBe(0);
    });
});
