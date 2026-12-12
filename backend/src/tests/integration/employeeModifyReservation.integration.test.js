// MH-13 - An employee modifies the details of a reservation: integration tests of
//   PUT /api/reservations/:reservationId/tables        (rearrange people across tables)
//   PUT /api/reservations/:reservationId/people        (add new people to a party)
//   PUT /api/reservations/:reservationId/requirements  (change / add dietary restrictions or allergies)
import { jest } from '@jest/globals';
import crypto from 'node:crypto';

const sendMail = jest.fn();
const nodemailerMock = {
    createTransport: jest.fn(() => ({ sendMail })),
    createTestAccount: jest.fn(async () => ({ user: 'test-user', pass: 'test-pass' })),
    getTestMessageUrl: jest.fn(() => false),
};
jest.unstable_mockModule('nodemailer', () => ({ default: nodemailerMock }));

const { default: request } = await import('supertest');
const { default: app } = await import('../../app.js');
const { prisma } = await import('../../../prisma.client.ts');

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const DAY = 24 * HOUR;
const stamp = Date.now();
const PASSWORD = 'password123';
const MISSING_ID = '00000000-0000-4000-8000-000000000000';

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
        data: { table_id: crypto.randomUUID(), number: `MH13-${stamp}-${key}`, seats },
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

const createReservation = async ({ slot = 'main', tables, hiker = null, requirements = [] }) => {
    const reservationId = crypto.randomUUID();
    const people = Object.values(tables).reduce((sum, seats) => sum + seats, 0);
    await prisma.reservation.create({
        data: {
            reservation_id: reservationId,
            people,
            slot_id: slotIds[slot],
            user_id: hiker ? users[hiker].user_id : null,
            temporary_name: hiker ? null : 'Walk-in Party',
            has_allergies: requirements.some((r) => r.allergies),
            reservation_requirement: {
                create: requirements.map((r) => ({ id: crypto.randomUUID(), ...r })),
            },
        },
    });
    await prisma.reservation_table.createMany({
        data: Object.entries(tables).map(([key, seats]) => ({
            id: crypto.randomUUID(), reservation_id: reservationId, table_id: tableIds[key], seats_reserved: seats,
        })),
    });
    return reservationId;
};

// Seats of a reservation in the DB, per table key (e.g. { A: 3 })
const seatsOf = async (reservationId) => {
    const rows = await prisma.reservation_table.findMany({ where: { reservation_id: reservationId } });
    return Object.fromEntries(rows.map((r) => [
        Object.keys(tableIds).find((key) => tableIds[key] === r.table_id),
        r.seats_reserved,
    ]));
};

const saved = (reservationId) => prisma.reservation.findUnique({
    where: { reservation_id: reservationId },
    include: { reservation_requirement: { select: { allergies: true, description: true } } },
});

// [{ table_id, seats_reserved }] body of PUT /tables from { tableKey: seats }
const allocation = (tables) => Object.entries(tables).map(([key, seats]) => ({ table_id: tableIds[key], seats_reserved: seats }));

const rearrange = (agent, reservationId, tables) =>
    agent.put(`/api/reservations/${reservationId}/tables`).send({ tables: allocation(tables) });
const setPeople = (agent, reservationId, people) =>
    agent.put(`/api/reservations/${reservationId}/people`).send({ people });
const setRequirements = (agent, reservationId, requirements) =>
    agent.put(`/api/reservations/${reservationId}/requirements`).send({ requirements });

const removeTestReservations = async () => {
    const ids = Object.values(slotIds);
    await prisma.reservation_table.deleteMany({ where: { reservation: { slot_id: { in: ids } } } });
    await prisma.reservation.deleteMany({ where: { slot_id: { in: ids } } }); // requirements are deleted in cascade
};

let employee;
let hiker;

beforeAll(async () => {
    await createUser('employee', 'employee');
    await createUser('anna', 'hiker');

    await createTable('A', 4);
    await createTable('B', 2);
    await createTable('C', 6);
    await createTable('D', 4);
    await createTable('E', 4);
    await createTable('F', 4);

    await createSlot('main', 5 * DAY, ['A', 'B', 'C']); // 12 seats
    await createSlot('other', 6 * DAY, ['D']);           // D is not a table of 'main'
    await createSlot('soon', 30 * MINUTE, ['E']);        // within 48h: a hiker could no longer change it
    await createSlot('started', -10 * MINUTE, ['F']);    // already started: nobody can change it

    employee = await loginAs('employee');
    hiker = await loginAs('anna');
});

// Every test starts with empty slots and no emails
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

describe('MH-13 authorization', () => {
    it.each([
        ['tables', (agent, id) => rearrange(agent, id, { B: 2 })],
        ['people', (agent, id) => setPeople(agent, id, 3)],
        ['requirements', (agent, id) => setRequirements(agent, id, [{ allergies: true, description: 'Nuts' }])],
    ])('PUT /%s responds 401 if not logged in and 403 if logged in as a hiker', async (_, call) => {
        const id = await createReservation({ tables: { A: 2 }, hiker: 'anna' });

        await call(request(app), id).expect(401);
        await call(hiker, id).expect(403); // even on the hiker's own reservation

        const reservation = await saved(id);
        expect(reservation.people).toBe(2);
        expect(reservation.reservation_requirement).toEqual([]);
        expect(await seatsOf(id)).toEqual({ A: 2 });
    });
});

describe('PUT /api/reservations/:reservationId/tables - rearrange people across tables', () => {
    it('moves a party to other tables of its slot and sends the "modified" email to the hiker', async () => {
        const id = await createReservation({ tables: { A: 3 }, hiker: 'anna' });

        const res = await rearrange(employee, id, { B: 2, C: 1 }).expect(200);

        expect(res.body).toMatchObject({ reservation_id: id, people: 3, changed: true, confirmation_sent: true });
        expect(res.body.tables.map((t) => [t.table_id, t.seats_reserved]).sort()).toEqual(
            [[tableIds.B, 2], [tableIds.C, 1]].sort(),
        );
        expect(await seatsOf(id)).toEqual({ B: 2, C: 1 });
        expect((await saved(id)).people).toBe(3);

        expect(sendMail).toHaveBeenCalledTimes(1);
        const [{ to, subject }] = sendMail.mock.calls[0];
        expect(to).toBe(users.anna.email);
        expect(subject).toBe('Mountain Hut - Booking updated');
    });

    it('makes room after a cancellation: the freed seats can be used to free a whole table', async () => {
        const cancelled = await createReservation({ tables: { C: 4 } });
        const split = await createReservation({ tables: { A: 4, C: 2 } }); // slot now has only B free

        // the cancelled party leaves 4 seats of C free: the split party is moved entirely to C
        await prisma.reservation_table.deleteMany({ where: { reservation_id: cancelled } });
        await prisma.reservation.delete({ where: { reservation_id: cancelled } });

        await rearrange(employee, split, { C: 6 }).expect(200);

        expect(await seatsOf(split)).toEqual({ C: 6 });
        // table A is now completely free for a new party of 4
        const availability = await request(app).get(`/api/slots/${slotIds.main}/availability?partySize=4`).expect(200);
        expect(availability.body.availableTables).toContainEqual(expect.objectContaining({ table_id: tableIds.A, remainingSeats: 4 }));
    });

    it('can reuse the seats the party itself already holds', async () => {
        const id = await createReservation({ tables: { A: 2, B: 2 } });
        await createReservation({ tables: { C: 6 } }); // only A has 2 free seats besides the party's own

        await rearrange(employee, id, { A: 4 }).expect(200);

        expect(await seatsOf(id)).toEqual({ A: 4 });
    });

    it('works for a temporary contact without sending any email', async () => {
        const id = await createReservation({ tables: { A: 2 } });

        const res = await rearrange(employee, id, { C: 2 }).expect(200);

        expect(res.body).toMatchObject({ changed: true, confirmation_sent: false });
        expect(await seatsOf(id)).toEqual({ C: 2 });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('works up to the start of the slot, even within 48 hours', async () => {
        const id = await createReservation({ slot: 'soon', tables: { E: 2 } });

        const res = await employee.put(`/api/reservations/${id}/tables`)
            .send({ tables: [{ table_id: tableIds.E, seats_reserved: 2 }] }).expect(200);

        expect(res.body.changed).toBe(false); // same allocation, but the request is accepted
    });

    it('does nothing and sends no email when the allocation is the same (in any order)', async () => {
        const id = await createReservation({ tables: { A: 2, B: 1 }, hiker: 'anna' });

        const res = await employee.put(`/api/reservations/${id}/tables`).send({
            tables: [{ table_id: tableIds.B, seats_reserved: 1 }, { table_id: tableIds.A.toUpperCase(), seats_reserved: 2 }],
        }).expect(200);

        expect(res.body).toMatchObject({ changed: false, confirmation_sent: false });
        expect(await seatsOf(id)).toEqual({ A: 2, B: 1 });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('responds 400 if the seats do not match the party size', async () => {
        const id = await createReservation({ tables: { A: 3 } });

        await rearrange(employee, id, { C: 2 }).expect(400);
        await rearrange(employee, id, { C: 4 }).expect(400);

        expect(await seatsOf(id)).toEqual({ A: 3 });
    });

    it('responds 400 and keeps the old tables if a table has not enough free seats', async () => {
        const id = await createReservation({ tables: { A: 3 } });
        await createReservation({ tables: { C: 5 } }); // C has 1 free seat

        const res = await rearrange(employee, id, { C: 3 }).expect(400);

        expect(res.body.error).toBe('Insufficient seats available on the requested tables');
        expect(await seatsOf(id)).toEqual({ A: 3 }); // the transaction is rolled back
    });

    it('responds 400 if more seats than the table has are requested', async () => {
        const id = await createReservation({ tables: { A: 2, C: 1 } });

        await rearrange(employee, id, { B: 3 }).expect(400);

        expect(await seatsOf(id)).toEqual({ A: 2, C: 1 });
    });

    it('responds 400 if a table is not assigned to the slot of the reservation', async () => {
        const id = await createReservation({ tables: { A: 2 } });

        const res = await rearrange(employee, id, { D: 2 }).expect(400);

        expect(res.body.error).toBe('Every table must be assigned to the reservation slot');
        expect(await seatsOf(id)).toEqual({ A: 2 });
    });

    it('responds 404 if a table does not exist', async () => {
        const id = await createReservation({ tables: { A: 2 } });

        await employee.put(`/api/reservations/${id}/tables`)
            .send({ tables: [{ table_id: MISSING_ID, seats_reserved: 2 }] }).expect(404);

        expect(await seatsOf(id)).toEqual({ A: 2 });
    });

    it('responds 404 if the reservation does not exist', async () => {
        await rearrange(employee, MISSING_ID, { A: 2 }).expect(404);
    });

    it('responds 400 if the slot has already started', async () => {
        const id = await createReservation({ slot: 'started', tables: { F: 2 } });

        await employee.put(`/api/reservations/${id}/tables`)
            .send({ tables: [{ table_id: tableIds.F, seats_reserved: 2 }] }).expect(400);
    });

    it('responds 422 for invalid data', async () => {
        const id = await createReservation({ tables: { A: 2 } });
        const put = (body) => employee.put(`/api/reservations/${id}/tables`).send(body);

        await employee.put('/api/reservations/abc/tables').send({ tables: allocation({ A: 2 }) }).expect(422);
        await put({}).expect(422);
        await put({ tables: [] }).expect(422);
        await put({ tables: [{ table_id: 'abc', seats_reserved: 2 }] }).expect(422);
        await put({ tables: [{ table_id: tableIds.B, seats_reserved: 0 }] }).expect(422);
        await put({ tables: [{ table_id: tableIds.B, seats_reserved: 1.5 }] }).expect(422);
        const duplicated = await put({
            tables: [{ table_id: tableIds.B, seats_reserved: 1 }, { table_id: tableIds.B.toUpperCase(), seats_reserved: 1 }],
        }).expect(422);
        expect(duplicated.body.errors[0].message).toBe('Table IDs must be unique');

        expect(await seatsOf(id)).toEqual({ A: 2 });
    });
});

describe('PUT /api/reservations/:reservationId/people - add new people to a party', () => {
    it('adds people on the free seats of the party\'s table and sends the "modified" email', async () => {
        const id = await createReservation({ tables: { A: 2 }, hiker: 'anna' });

        const res = await setPeople(employee, id, 4).expect(200);

        expect(res.body).toMatchObject({ reservation_id: id, people: 4, changed: true, confirmation_sent: true });
        expect((await saved(id)).people).toBe(4);
        expect(await seatsOf(id)).toEqual({ A: 4 });

        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(sendMail.mock.calls[0][0].to).toBe(users.anna.email);
    });

    it('reassigns the whole party when its tables are full', async () => {
        const id = await createReservation({ tables: { B: 2 } });

        await setPeople(employee, id, 5).expect(200);

        const seats = await seatsOf(id);
        expect(Object.values(seats).reduce((sum, s) => sum + s, 0)).toBe(5);
        expect((await saved(id)).people).toBe(5);
    });

    it('works for a temporary contact (no email) and accepts the number as a string', async () => {
        const id = await createReservation({ tables: { C: 2 } });

        const res = await setPeople(employee, id, '3').expect(200);

        expect(res.body).toMatchObject({ people: 3, changed: true, confirmation_sent: false });
        expect(await seatsOf(id)).toEqual({ C: 3 });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('works up to the start of the slot, even within 48 hours', async () => {
        const id = await createReservation({ slot: 'soon', tables: { E: 2 } });

        await setPeople(employee, id, 3).expect(200);

        expect(await seatsOf(id)).toEqual({ E: 3 });
    });

    it('does nothing and sends no email when the party size is the same', async () => {
        const id = await createReservation({ tables: { A: 2 }, hiker: 'anna' });

        const res = await setPeople(employee, id, 2).expect(200);

        expect(res.body).toMatchObject({ changed: false, confirmation_sent: false });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('responds 400 if the new party size is smaller than the current one', async () => {
        const id = await createReservation({ tables: { A: 3 } });

        await setPeople(employee, id, 2).expect(400);

        expect((await saved(id)).people).toBe(3);
        expect(await seatsOf(id)).toEqual({ A: 3 });
    });

    it('responds 400 and changes nothing if the slot has not enough free seats', async () => {
        const id = await createReservation({ tables: { A: 4 } });
        await createReservation({ tables: { C: 6, B: 1 } }); // 1 free seat left in the slot

        const res = await setPeople(employee, id, 6).expect(400);

        expect(res.body.error).toBe('Insufficient seats available for this party size');
        expect((await saved(id)).people).toBe(4);
        expect(await seatsOf(id)).toEqual({ A: 4 });
    });

    it('responds 404 if the reservation does not exist', async () => {
        await setPeople(employee, MISSING_ID, 3).expect(404);
    });

    it('responds 400 if the slot has already started', async () => {
        const id = await createReservation({ slot: 'started', tables: { F: 2 } });

        await setPeople(employee, id, 3).expect(400);

        expect((await saved(id)).people).toBe(2);
    });

    it('responds 422 for invalid data', async () => {
        const id = await createReservation({ tables: { A: 2 } });

        await setPeople(employee, 'abc', 3).expect(422);
        await employee.put(`/api/reservations/${id}/people`).send({}).expect(422);
        await setPeople(employee, id, 0).expect(422);
        await setPeople(employee, id, -1).expect(422);
        await setPeople(employee, id, 2.5).expect(422);
        await setPeople(employee, id, 'abc').expect(422);
        await setPeople(employee, id, true).expect(422);

        expect((await saved(id)).people).toBe(2);
    });
});

describe('PUT /api/reservations/:reservationId/requirements - change / add dietary restrictions or allergies', () => {
    it('adds requirements to a party, sets the allergy flag and sends the "modified" email', async () => {
        const id = await createReservation({ tables: { A: 3 }, hiker: 'anna' });

        const res = await setRequirements(employee, id, [
            { allergies: false, description: '  One vegetarian  ' },
            { allergies: true, description: 'Peanuts' },
        ]).expect(200);

        // allergies first, descriptions trimmed
        expect(res.body).toMatchObject({
            changed: true,
            confirmation_sent: true,
            has_allergies: true,
            requirements: [
                { allergies: true, description: 'Peanuts' },
                { allergies: false, description: 'One vegetarian' },
            ],
        });
        const reservation = await saved(id);
        expect(reservation.has_allergies).toBe(true);
        expect(reservation.reservation_requirement).toHaveLength(2);

        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(sendMail.mock.calls[0][0].text).toContain('Peanuts');
    });

    it('replaces the existing requirements and updates the allergy flag', async () => {
        const id = await createReservation({ tables: { A: 2 }, requirements: [{ allergies: true, description: 'Gluten' }] });

        const res = await setRequirements(employee, id, [{ allergies: false, description: 'Vegan' }]).expect(200);

        expect(res.body.requirements).toEqual([{ allergies: false, description: 'Vegan' }]);
        const reservation = await saved(id);
        expect(reservation.has_allergies).toBe(false);
        expect(reservation.reservation_requirement).toEqual([{ allergies: false, description: 'Vegan' }]);
    });

    it.each([[null], [[]]])('clears all the requirements with %j', async (requirements) => {
        const id = await createReservation({ tables: { A: 2 }, requirements: [{ allergies: true, description: 'Gluten' }] });

        const res = await setRequirements(employee, id, requirements).expect(200);

        expect(res.body).toMatchObject({ changed: true, requirements: [], has_allergies: false });
        const reservation = await saved(id);
        expect(reservation.has_allergies).toBe(false);
        expect(reservation.reservation_requirement).toEqual([]);
    });

    it('does nothing and sends no email when the requirements are the same (in any order)', async () => {
        const id = await createReservation({
            tables: { A: 2 }, hiker: 'anna',
            requirements: [{ allergies: true, description: 'Gluten' }, { allergies: false, description: 'Vegan' }],
        });

        const res = await setRequirements(employee, id, [
            { allergies: false, description: 'Vegan' }, { allergies: true, description: 'Gluten' },
        ]).expect(200);

        expect(res.body).toMatchObject({ changed: false, confirmation_sent: false });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('works up to the start of the slot, even within 48 hours', async () => {
        const id = await createReservation({ slot: 'soon', tables: { E: 2 } });

        await setRequirements(employee, id, [{ allergies: true, description: 'Lactose' }]).expect(200);

        expect((await saved(id)).has_allergies).toBe(true);
    });

    it('responds 422 if there are more requirements than people, but accepts them after new people are added', async () => {
        const id = await createReservation({ tables: { A: 1 } });
        const requirements = [{ allergies: true, description: 'Nuts' }, { allergies: false, description: 'Vegan' }];

        await setRequirements(employee, id, requirements).expect(422);
        expect((await saved(id)).reservation_requirement).toEqual([]);

        await setPeople(employee, id, 2).expect(200);
        await setRequirements(employee, id, requirements).expect(200);
        expect((await saved(id)).reservation_requirement).toHaveLength(2);
    });

    it('responds 404 if the reservation does not exist', async () => {
        await setRequirements(employee, MISSING_ID, [{ allergies: true, description: 'Nuts' }]).expect(404);
    });

    it('responds 400 if the slot has already started', async () => {
        const id = await createReservation({ slot: 'started', tables: { F: 2 } });

        await setRequirements(employee, id, [{ allergies: true, description: 'Nuts' }]).expect(400);

        expect((await saved(id)).reservation_requirement).toEqual([]);
    });

    it('responds 422 for invalid data', async () => {
        const id = await createReservation({ tables: { A: 2 }, requirements: [{ allergies: true, description: 'Gluten' }] });

        await setRequirements(employee, 'abc', []).expect(422);
        await employee.put(`/api/reservations/${id}/requirements`).send({}).expect(422); // the field is required
        await setRequirements(employee, id, 'Gluten').expect(422);
        await setRequirements(employee, id, [{ allergies: 'yes', description: 'Nuts' }]).expect(422);
        await setRequirements(employee, id, [{ allergies: true, description: '   ' }]).expect(422);
        await setRequirements(employee, id, [{ allergies: true, description: 'x'.repeat(501) }]).expect(422);

        expect((await saved(id)).reservation_requirement).toEqual([{ allergies: true, description: 'Gluten' }]);
    });
});
