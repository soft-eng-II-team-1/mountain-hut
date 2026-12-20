import crypto from 'node:crypto';
import request from 'supertest';
import app from '../../app.js';
import { prisma } from '../../../prisma.client.ts';

const HOUR = 60 * 60 * 1000;
const stamp = Date.now();
const PASSWORD = 'password123';

const users = {};
const tables = [];
let slot;

const createUser = async (key, role) => {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(PASSWORD, salt, 64).toString('hex'); // same as UserDAO
    users[key] = await prisma.user.create({
        data: {
            user_id: crypto.randomUUID(), role, name: 'Test', surname: key,
            email: `occupancy.${key}.${stamp}@test.it`, hash, salt,
        },
    });
};

const loginAs = async (key) => {
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: users[key].email, password: PASSWORD }).expect(200);
    return agent;
};

beforeAll(async () => {
    await createUser('employee', 'employee');
    await createUser('warden', 'warden');

    for (const seats of [4, 6]) {
        tables.push(await prisma.table.create({
            data: { table_id: crypto.randomUUID(), number: `OC-${seats}-${stamp}`, seats },
        }));
    }

    // a slot far in the future, so no other test data falls in its period
    const start = new Date(Date.now() + 5000 * 24 * HOUR);
    slot = await prisma.slot.create({
        data: {
            slot_id: crypto.randomUUID(), date_time_start: start, date_time_end: new Date(start.getTime() + 2 * HOUR),
            slot_table: { create: tables.map((t) => ({ id: crypto.randomUUID(), table_id: t.table_id })) },
        },
    });

    // 3 seats booked: 2 on the first table, 1 on the second
    await prisma.reservation.create({
        data: {
            reservation_id: crypto.randomUUID(), people: 3, slot_id: slot.slot_id, temporary_name: 'Mario Rossi',
            reservation_table: {
                create: [
                    { id: crypto.randomUUID(), table_id: tables[0].table_id, seats_reserved: 2 },
                    { id: crypto.randomUUID(), table_id: tables[1].table_id, seats_reserved: 1 },
                ],
            },
        },
    });
});

afterAll(async () => {
    if (slot) {
        await prisma.reservation_table.deleteMany({ where: { reservation: { slot_id: slot.slot_id } } });
        await prisma.reservation.deleteMany({ where: { slot_id: slot.slot_id } });
        await prisma.slot_table.deleteMany({ where: { slot_id: slot.slot_id } });
        await prisma.slot.delete({ where: { slot_id: slot.slot_id } });
    }
    await prisma.table.deleteMany({ where: { table_id: { in: tables.map((t) => t.table_id) } } });
    await prisma.user.deleteMany({ where: { user_id: { in: Object.values(users).map((u) => u.user_id) } } });
    await prisma.$disconnect();
});

const expected = () => ({
    slot_id: slot.slot_id,
    date_time_start: slot.date_time_start.toISOString(),
    date_time_end: slot.date_time_end.toISOString(),
    total_seats: 10,
    booked_seats: 3,
    remaining_seats: 7,
});

describe('GET /api/slots/occupancy', () => {
    it('returns the booked and remaining seats of the slots in the period', async () => {
        const agent = await loginAs('employee');
        const from = new Date(slot.date_time_start.getTime() - HOUR).toISOString();
        const to = new Date(slot.date_time_end.getTime() + HOUR).toISOString();

        const res = await agent.get('/api/slots/occupancy').query({ from, to }).expect(200);

        expect(res.body).toEqual([expected()]);
    });

    it('responds 401 if not logged in and 403 to a warden', async () => {
        await request(app).get('/api/slots/occupancy').expect(401);

        const agent = await loginAs('warden');
        await agent.get('/api/slots/occupancy').expect(403);
    });
});

describe('GET /api/slots/:slotId/occupancy', () => {
    it('returns the occupancy of the slot', async () => {
        const agent = await loginAs('employee');

        const res = await agent.get(`/api/slots/${slot.slot_id}/occupancy`).expect(200);

        expect(res.body).toEqual(expected());
    });

    it('responds 404 if the slot does not exist and 422 if the id is not a UUID', async () => {
        const agent = await loginAs('employee');

        await agent.get(`/api/slots/${crypto.randomUUID()}/occupancy`).expect(404);
        await agent.get('/api/slots/abc/occupancy').expect(422);
    });
});
