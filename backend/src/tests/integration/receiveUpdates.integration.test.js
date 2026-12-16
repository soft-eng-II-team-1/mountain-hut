// MH-14 - Receive updates: the hiker gets an email when an employee changes the reservation (MH-13).
// Only the email is checked here; the changes themselves are tested in employeeModifyReservation (MH-13).
// Everything is real (routes, DAO, email services, mailer.js, database) except the SMTP server:
// the emails end up in sendMail.mock.calls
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

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const stamp = Date.now();
const PASSWORD = 'password123';
const STAFF_SUBJECT = 'Mountain Hut - Your reservation was modified by hut staff';

// All the test data has unique names/ids, so it does not clash with the seed and is removed at the end
const users = {};
const tables = {};
const slots = {};

const createUser = async (key, role, name, surname) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex'); // same as UserDAO
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(), role, name, surname,
            email: `${key}.${stamp}@test.it`.toLowerCase(), hash, salt,
        },
    });
};

const createTable = async (key, seats) => {
    tables[key] = await prisma.table.create({
        data: { table_id: crypto.randomUUID(), number: `MH14-${stamp}-${key}`, seats },
    });
};

const createSlot = async (key, startsIn, tableKeys) => {
    const start = new Date(Date.now() + startsIn);
    start.setUTCMinutes(0, 0, 0);
    slots[key] = await prisma.slot.create({
        data: { slot_id: crypto.randomUUID(), date_time_start: start, date_time_end: new Date(start.getTime() + 2 * HOUR) },
    });
    for (const tableKey of tableKeys) {
        await prisma.slot_table.create({
            data: { id: crypto.randomUUID(), slot_id: slots[key].slot_id, table_id: tables[tableKey].table_id },
        });
    }
};

// Returns an agent that keeps the session cookie of the given user
const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

// Saves a reservation of `hiker` (or of a temporary contact if null) with the given seats, e.g. { A: 2 }
const createReservation = async ({ seats, hiker = null, requirements = [] }) => {
    const reservationId = crypto.randomUUID();
    await prisma.reservation.create({
        data: {
            reservation_id: reservationId,
            people: Object.values(seats).reduce((sum, n) => sum + n, 0),
            slot_id: slots.main.slot_id,
            user_id: hiker ? users[hiker].user_id : null,
            temporary_name: hiker ? null : 'Walk-in Party',
            has_allergies: requirements.some((r) => r.allergies),
            reservation_requirement: { create: requirements.map((r) => ({ id: crypto.randomUUID(), ...r })) },
        },
    });
    await prisma.reservation_table.createMany({
        data: Object.entries(seats).map(([key, n]) => ({
            id: crypto.randomUUID(), reservation_id: reservationId, table_id: tables[key].table_id, seats_reserved: n,
        })),
    });
    return reservationId;
};

const rearrange = (reservationId, seats) => employee.put(`/api/reservations/${reservationId}/tables`)
    .send({ tables: Object.entries(seats).map(([key, n]) => ({ table_id: tables[key].table_id, seats_reserved: n })) });
const setPeople = (reservationId, people) => employee.put(`/api/reservations/${reservationId}/people`).send({ people });
const setRequirements = (reservationId, requirements) =>
    employee.put(`/api/reservations/${reservationId}/requirements`).send({ requirements });

// "MH14-...-A (2 seats)"
const seatsText = (key, n) => `${tables[key].number} (${n} ${n === 1 ? 'seat' : 'seats'})`;

// Emails sent so far, as passed to nodemailer: { from, to, subject, text, html }
const sentEmails = () => sendMail.mock.calls.map(([message]) => message);

const removeTestReservations = async () => {
    await prisma.reservation_table.deleteMany({ where: { reservation: { slot_id: slots.main.slot_id } } });
    await prisma.reservation.deleteMany({ where: { slot_id: slots.main.slot_id } });
};

let employee;

beforeAll(async () => {
    await createUser('anna', 'hiker', 'Anna', 'Bianchi');
    await createUser('bruno', 'hiker', 'Bruno', 'Verdi');
    await createUser('employee', 'employee', 'Emma', 'Staff');

    await createTable('A', 4);
    await createTable('B', 2);
    await createTable('C', 6);
    await createSlot('main', 5 * DAY, ['A', 'B', 'C']);

    employee = await loginAs('employee');
});

// Every test starts with an empty slot and no emails
beforeEach(async () => {
    await removeTestReservations();
    sendMail.mockReset();
    sendMail.mockResolvedValue({ messageId: 'test-message-id' });
});

afterAll(async () => {
    await removeTestReservations();
    await prisma.slot_table.deleteMany({ where: { slot_id: slots.main.slot_id } });
    await prisma.slot.deleteMany({ where: { slot_id: slots.main.slot_id } });
    await prisma.table.deleteMany({ where: { table_id: { in: Object.values(tables).map((t) => t.table_id) } } });
    await prisma.user.deleteMany({ where: { user_id: { in: Object.values(users).map((u) => u.user_id) } } });
    await prisma.$disconnect();
});

describe('Email to the hiker when an employee changes the reservation', () => {
    it('after moving the party to other tables: what changed and the complete reservation', async () => {
        const id = await createReservation({ seats: { A: 3 }, hiker: 'anna', requirements: [{ allergies: false, description: 'Vegan' }] });

        const res = await rearrange(id, { B: 2, C: 1 }).expect(200);

        expect(res.body).toMatchObject({ changed: true, confirmation_sent: true });
        expect(sendMail).toHaveBeenCalledTimes(1);
        const [{ from, to, subject, text, html }] = sentEmails();
        expect(from).toContain('Mountain Hut System');
        expect(to).toBe(users.anna.email);
        expect(subject).toBe(STAFF_SUBJECT);
        expect(text).toContain('Dear Anna Bianchi,');
        expect(text).toContain('hut staff have modified your reservation at Fond des Fours Mountain Hut.');

        // only the tables changed
        expect(text).toContain(`What changed:\nTables: ${seatsText('A', 3)} → ${seatsText('B', 2)}, ${seatsText('C', 1)}\n\n`);

        const start = slots.main.date_time_start;
        const hutTime = (date) => date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Rome' });
        expect(text).toContain(`Booking reference: ${id}`);
        expect(text).toContain(`Date: ${start.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' })}`);
        expect(text).toContain(`Time: ${hutTime(start)} - ${hutTime(slots.main.date_time_end)}`);
        expect(text).toContain('Party size: 3 people');
        expect(text).toContain('Requirements: Vegan');

        expect(html).toContain('Reservation modified by hut staff');
        expect(html).toContain(seatsText('A', 3));
    });

    it('after adding people: the new party size and tables', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });

        await setPeople(id, 4).expect(200);

        const [{ text }] = sentEmails();
        expect(text).toContain('Party size: 2 people → 4 people');
        expect(text).toContain(`Tables: ${seatsText('A', 2)} → ${seatsText('A', 4)}`);
    });

    it('after changing the requirements: the new allergies, escaped in the html', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });

        await setRequirements(id, [{ allergies: true, description: 'Nuts & <peanuts>' }]).expect(200);

        const [{ text, html }] = sentEmails();
        expect(text).toContain('Requirements: None → ALLERGY: Nuts & <peanuts>');
        expect(html).toContain('ALLERGY: Nuts &amp; &lt;peanuts&gt;');
        expect(html).not.toContain('<peanuts>');
    });

    it('is sent only to the hiker of the changed reservation', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });
        await createReservation({ seats: { C: 2 }, hiker: 'bruno' });

        await setPeople(id, 3).expect(200);

        expect(sentEmails().map((email) => email.to)).toEqual([users.anna.email]);
    });

    it('is not sent when nothing changes, the change is refused or the reservation is of a temporary contact', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });
        const walkIn = await createReservation({ seats: { B: 2 } });

        const same = await setPeople(id, 2).expect(200);
        await setPeople(id, 20).expect(400); // not enough seats
        const temporary = await setPeople(walkIn, 3).expect(200);

        expect(same.body).toMatchObject({ changed: false, confirmation_sent: false });
        expect(temporary.body).toMatchObject({ changed: true, confirmation_sent: false, hiker: null });
        expect(sendMail).not.toHaveBeenCalled();
    });

    it('keeps the change even if the email cannot be sent, and tells the client', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });
        sendMail.mockRejectedValue(new Error('SMTP server unavailable'));
        const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

        const res = await setPeople(id, 3).expect(200);

        expect(res.body).toMatchObject({ people: 3, changed: true, confirmation_sent: false });
        const saved = await prisma.reservation.findUnique({ where: { reservation_id: id } });
        expect(saved.people).toBe(3);
        expect(consoleErrorSpy).toHaveBeenCalled(); // the failure is logged
        consoleErrorSpy.mockRestore();
    });

    it('is not the email of MH-06: a change made by the hiker keeps its own email', async () => {
        const id = await createReservation({ seats: { A: 2 }, hiker: 'anna' });
        const anna = await loginAs('anna');

        await anna.put(`/api/reservations/${id}`).send({ slot_id: slots.main.slot_id, people: 3, requirements: null }).expect(200);

        const [{ subject, text }] = sentEmails();
        expect(subject).toBe('Mountain Hut - Booking updated');
        expect(text).not.toContain('hut staff');
    });
});
