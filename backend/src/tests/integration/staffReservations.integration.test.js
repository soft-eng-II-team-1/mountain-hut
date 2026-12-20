import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { prisma } from '../../../prisma.client.ts';

const HOUR = 60 * 60 * 1000;
const stamp = Date.now();
const PASSWORD = 'password123';

const users = {};
const slots = {};
const reservations = {};
let table;

const createUser = async (key, role, extra = {}) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex'); // same as UserDAO
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(), role, name: 'Test', surname: key,
            email: `staffres.${key}.${stamp}@test.it`, hash, salt, ...extra,
        },
    });
};

const createSlot = async (key, startsIn) => {
    const start = new Date(Date.now() + startsIn);
    slots[key] = await prisma.slot.create({
        data: {
            slot_id: crypto.randomUUID(), date_time_start: start,
            date_time_end: new Date(start.getTime() + HOUR), menu: 'Polenta',
        },
    });
};

const createReservation = async (key, slotKey, data) => {
    reservations[key] = await prisma.reservation.create({
        data: {
            reservation_id: crypto.randomUUID(), people: 2, slot_id: slots[slotKey].slot_id, has_allergies: true,
            reservation_requirement: { create: [{ id: crypto.randomUUID(), allergies: true, description: 'Nuts' }] },
            reservation_table: { create: [{ id: crypto.randomUUID(), table_id: table.table_id, seats_reserved: 2 }] },
            ...data,
        },
    });
};

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

// Expected response for a reservation created above
const expectedDetails = (key, slotKey, contact) => ({
    reservation_id: reservations[key].reservation_id,
    people: 2,
    requirements: [{ allergies: true, description: 'Nuts' }],
    has_allergies: true,
    slot: {
        slot_id: slots[slotKey].slot_id,
        date_time_start: slots[slotKey].date_time_start.toISOString(),
        date_time_end: slots[slotKey].date_time_end.toISOString(),
    },
    tables: [{ table_id: table.table_id, number: table.number, seats_reserved: 2, seats: 6 }],
    ...contact,
});

const registeredContact = () => ({
    hiker: {
        user_id: users.hiker.user_id, name: 'Test', surname: 'hiker', email: users.hiker.email,
        phone: '+39 3331234567', emergency_contact: '+39 3337654321', notes: 'Asthma',
    },
    temporary_name: null,
    temporary_phone: null,
});

const temporaryContact = { hiker: null, temporary_name: 'Mario Rossi', temporary_phone: '+39 3330000000' };

beforeAll(async () => {
    await createUser('employee', 'employee');
    await createUser('warden', 'warden');
    await createUser('hiker', 'hiker', { phone: '+39 3331234567', emergency_contact: '+39 3337654321', notes: 'Asthma' });

    table = await prisma.table.create({ data: { table_id: crypto.randomUUID(), number: `SR-${stamp}`, seats: 6 } });

    await createSlot('later', 48 * HOUR);
    await createSlot('soon', 24 * HOUR);
    await createSlot('past', -24 * HOUR);

    await createReservation('registered', 'later', { user_id: users.hiker.user_id });
    await createReservation('temporary', 'soon', { temporary_name: 'Mario Rossi', temporary_phone: '+39 3330000000' });
    await createReservation('past', 'past', { user_id: users.hiker.user_id });
});

afterAll(async () => {
    const slotIds = Object.values(slots).map((s) => s.slot_id);
    await prisma.reservation_table.deleteMany({ where: { reservation: { slot_id: { in: slotIds } } } });
    await prisma.reservation.deleteMany({ where: { slot_id: { in: slotIds } } });
    await prisma.slot.deleteMany({ where: { slot_id: { in: slotIds } } });
    if (table) await prisma.table.delete({ where: { table_id: table.table_id } });
    await prisma.user.deleteMany({ where: { user_id: { in: Object.values(users).map((u) => u.user_id) } } });
    await prisma.$disconnect();
});

describe('GET /api/reservations', () => {
    it.each(['employee', 'warden'])('returns the future reservations to the %s, ordered by slot start', async (role) => {
        const agent = await loginAs(role);

        const res = await agent.get('/api/reservations').expect(200);

        // the DB can contain other reservations
        const ids = Object.values(reservations).map((r) => r.reservation_id);
        expect(res.body.filter((r) => ids.includes(r.reservation_id))).toEqual([
            expectedDetails('temporary', 'soon', temporaryContact),
            expectedDetails('registered', 'later', registeredContact()),
        ]);
    });

    it('responds 401 if not logged in and 403 to a hiker', async () => {
        await request(app).get('/api/reservations').expect(401);

        const agent = await loginAs('hiker');
        await agent.get('/api/reservations').expect(403);
    });
});

describe('GET /api/reservations/staff/:reservationId', () => {
    const url = (id) => `/api/reservations/staff/${id}`;

    it('returns the details of a reservation of a registered hiker', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get(url(reservations.registered.reservation_id)).expect(200);

        expect(res.body).toEqual(expectedDetails('registered', 'later', registeredContact()));
    });

    it('returns the details of a reservation of a temporary contact', async () => {
        const agent = await loginAs('warden');

        const res = await agent.get(url(reservations.temporary.reservation_id)).expect(200);

        expect(res.body).toEqual(expectedDetails('temporary', 'soon', temporaryContact));
    });

    it('responds 404 if the reservation does not exist and 422 if the id is not a UUID', async () => {
        const agent = await loginAs('employee');

        await agent.get(url(crypto.randomUUID())).expect(404);
        await agent.get(url('abc')).expect(422);
    });

    it('responds 401 if not logged in and 403 to a hiker', async () => {
        await request(app).get(url(reservations.registered.reservation_id)).expect(401);

        const agent = await loginAs('hiker');
        await agent.get(url(reservations.registered.reservation_id)).expect(403);
    });
});
