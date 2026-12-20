import { prisma } from '../../prisma.client.ts';
import crypto from 'crypto';
import { assignTables } from '../services/tableAssignment.js';
import { isSerializationConflict, runSerializable } from './transaction.js';

// How many times a booking is retried when it collides with a concurrent one on the same slot
const MAX_BOOKING_ATTEMPTS = 3;

//error with a code that the routes translates into an HTTP status 
export class ReservationError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

// MH-06 : a reservation can be changed only up to 48h before its current slot starts
const MODIFICATION_CUTOFF_MS = 48 * 60 * 60 * 1000; // 48 hours in milliseconds

// a slot can be booked only up to 2 hours before it starts (valid also when moving a reservation)
const BOOKING_CUTOFF_MS = 2 * 60 * 60 * 1000; // 2 hours in milliseconds

const concurrentBooking = () => new ReservationError('CONCURRENT_UPDATE', 'The slot is being booked by other hikers, please try again');

// rows of reservation_requirement for a list of { allergies, description }
const toRequirementRows = (requirements) => requirements.map(r => ({
    id: crypto.randomUUID(), allergies: r.allergies, description: r.description
}));

// order used in every response and in the email: allergies first, so the kitchen sees them at the top
const REQUIREMENTS_ORDER = [{ allergies: 'desc' }, { description: 'asc' }];

const sortRequirements = (requirements) => [...requirements].sort((a, b) =>
    (b.allergies - a.allergies) || a.description.localeCompare(b.description));

const employeeRequirementsKey = (list) => JSON.stringify(
    list
        .map(r => [r.allergies, r.description])
        .sort((a, b) => (Number(a[0]) - Number(b[0])) || a[1].localeCompare(b[1]))
);

const allocationKey = (rows) => JSON.stringify(
    rows
        .map(r => [r.table_id, r.seats_reserved])
        .sort((a, b) => a[0].localeCompare(b[0]) || (a[1] - b[1]))
);

const checkEmployeeModificationTime = (slot) => {
    if (slot.date_time_start.getTime() <= Date.now()) {
        throw new ReservationError('TOO_LATE', 'Reservations can be changed only before the slot starts');
    }
};

const formatReservation = (reservation) => ({
    reservation_id: reservation.reservation_id,
    people: reservation.people,
    requirements: sortRequirements(reservation.reservation_requirement),
    // derived from the list, so it can never disagree with it (e.g. rows migrated with the flag but no text)
    has_allergies: reservation.reservation_requirement.some(r => r.allergies),
    slot: {
        slot_id: reservation.slot.slot_id,
        date_time_start: reservation.slot.date_time_start,
        date_time_end: reservation.slot.date_time_end
    },
    hiker: reservation.user,
    tables: reservation.reservation_table
        .map(rt => ({ table_id: rt.table_id, number: rt.table.number, seats_reserved: rt.seats_reserved }))
        .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }))
});

const STAFF_RESERVATION_INCLUDE = {
    slot: true,
    user: { select: { user_id: true, name: true, surname: true, email: true, phone: true, emergency_contact: true, notes: true } },
    reservation_table: { include: { table: true } },
    reservation_requirement: { select: { allergies: true, description: true } }
};

// staff also sees the temporary contact and the total seats of each table
const formatStaffReservation = (reservation) => {
    const details = formatReservation(reservation);
    const seats = new Map(reservation.reservation_table.map(rt => [rt.table_id, rt.table.seats]));
    return {
        ...details,
        temporary_name: reservation.temporary_name,
        temporary_phone: reservation.temporary_phone,
        tables: details.tables.map(t => ({ ...t, seats: seats.get(t.table_id) }))
    };
};


class ReservationDAO {
    // `db` can be a transaction client, so the check sees the same snapshot used to save
    static async checkAvailability(slotId, partySize, db = prisma) {
        const slot = await db.slot.findUnique({
            where: { slot_id: slotId },
            select: { slot_id: true, date_time_start: true, date_time_end: true }
        });
        if (!slot) {
            throw new Error("Slot not found");
        }

        // 1. Fetch all tables assigned to this specific slot
        const slotTables = await db.slot_table.findMany({
            where: { slot_id: slotId },
            include: { table: true }
        });

        if (!slotTables.length) {
            throw new Error("No tables are assigned to this slot yet.");
        }

        // 2. Fetch all existing reservations for this slot to see what is taken
        const existingReservations = await db.reservation_table.findMany({
            where: { reservation: { slot_id: slotId } }
        });

        // 3. Calculate remaining capacity per table
        let totalAvailableSeats = 0;
        const availableTables = slotTables.map(st => {
            const tableId = st.table_id;
            const totalSeats = st.table.seats;

            // Sum seats already reserved on this specific table for this slot
            const seatsTaken = existingReservations
                .filter(rt => rt.table_id === tableId)
                .reduce((sum, rt) => sum + rt.seats_reserved, 0);

            const remainingSeats = totalSeats - seatsTaken;
            totalAvailableSeats += remainingSeats;

            return {
                table_id: tableId,
                number: st.table.number,
                remainingSeats
            };
        }).filter(table => table.remainingSeats > 0);

        // 4. Enforce business rule: the party must fit in the free seats of the slot.
        //    Since a party can be split over any number of tables, this is also
        //    enough to guarantee that assignTables() finds an assignment.
        if (totalAvailableSeats < partySize) {
            return { available: false, slot, totalAvailableSeats, availableTables: [], suggestedTables: [] };
        }

        // Preview the same seating rules used for booking, without reserving any seats.
        const suggestedTables = assignTables(availableTables, partySize);

        return {
            available: true,
            slot,
            totalAvailableSeats,
            availableTables,
            suggestedTables
        };
    }

    // `requirements` are the optional needs of the party: list of { allergies, description }, [] if none
    static async saveReservation(userId, slotId, people, requirements = [], options = {}) {
        // Checks and inserts run in a SERIALIZABLE transaction: two hikers booking the
        // same slot at the same time cannot both read the same free seats (overbooking),
        // and the same hiker cannot create two reservations for the slot.
        for (let attempt = 1; ; attempt++) {
            try {
                return await prisma.$transaction(
                    tx => this.createReservation(tx, userId, slotId, people, requirements, options),
                    { isolationLevel: 'Serializable' }
                );
            } catch (error) {
                if (!isSerializationConflict(error)) {
                    throw error;
                }
                if (attempt >= MAX_BOOKING_ATTEMPTS) {
                    throw new Error("The slot is being booked by other hikers, please try again");
                }
            }
        }
    }

    static async saveEmployeeReservation({ slotId, people, userId = null, temporaryName = null, temporaryPhone = null, requirements = [] }) {
        return this.saveReservation(userId, slotId, people, requirements, {
            employeeBooking: true, temporaryName, temporaryPhone
        });
    }

    // Must be called inside a transaction (see saveReservation)
    static async createReservation(tx, userId, slotId, people, requirements = [], options = {}) {
        const { employeeBooking = false, temporaryName = null, temporaryPhone = null } = options;

        // 1. Fetch slot to check the 2-hour cutoff rule
        const slot = await tx.slot.findUnique({
            where: { slot_id: slotId }
        });
        if (!slot) {
            throw new Error("Slot not found");
        }

        const now = new Date();
        const twoHoursInMs = 2 * 60 * 60 * 1000;
        if (employeeBooking && new Date(slot.date_time_start) <= now) {
            throw new Error("Reservations must be made before the slot starts");
        }
        if (!employeeBooking && new Date(slot.date_time_start) - now < twoHoursInMs) {
            throw new Error("Reservations must be made at least 2 hours before the slot starts");
        }

        if (employeeBooking && userId !== null) {
            const hiker = await tx.user.findUnique({
                where: { user_id: userId },
                select: { role: true }
            });
            if (!hiker || hiker.role !== 'hiker') {
                throw new Error("Hiker not found");
            }
        }

        // Temporary contacts have no shared user ID and must not match each other.
        if (userId !== null) {
            const existingBooking = await tx.reservation.findFirst({
                where: { slot_id: slotId, user_id: userId }
            });
            if (existingBooking) {
                throw new Error("You already have a reservation for this time slot");
            }
        }

        // 3. Check total seat availability
        const availability = await this.checkAvailability(slotId, people, tx);
        if (!availability.available) {
            throw new Error("Insufficient seats available for this party size");
        }

        // 4. Table assignment: one table if possible, otherwise the fewest tables
        //    with the smallest set of free seats (see services/tableAssignment.js)
        const tableAssignments = assignTables(availability.availableTables, people);
        if (!tableAssignments) {
            throw new Error("Insufficient seats available for this party size");
        }

        // 5. Save the reservation and its tables
        const newReservationId = crypto.randomUUID();

        if (employeeBooking && new Date(slot.date_time_start) <= new Date()) {
            throw new Error("Reservations must be made before the slot starts");
        }

        const newReservation = await tx.reservation.create({
            data: {
                reservation_id: newReservationId,
                people: people,
                has_allergies: requirements.some(r => r.allergies),
                reservation_requirement: { create: toRequirementRows(requirements) },
                slot_id: slotId,
                user_id: userId,
                ...(employeeBooking ? { temporary_name: temporaryName, temporary_phone: temporaryPhone } : {})
            }
        });

        await tx.reservation_table.createMany({
            data: tableAssignments.map(assignment => ({
                id: crypto.randomUUID(),
                reservation_id: newReservationId,
                table_id: assignment.table_id,
                seats_reserved: assignment.seats_reserved
            }))
        });

        return {
            ...newReservation,
            requirements: sortRequirements(requirements),
            tables: tableAssignments
        };
    }

    //change slot, partySize and requirements of a reservation
    //booking reference doesn't change, table are reassigned when strictly necessary
    //returns { changed : false} if nothing changed
    static async updateReservation(reservationId, userId, { slotId, people, requirements }) {
        return runSerializable(async (tx) => {
            //Hiker's reservation
            const reservation = await tx.reservation.findFirst({
                where: { reservation_id: reservationId, user_id: userId },
                include: { slot: true, reservation_table: true, reservation_requirement: { select: { allergies: true, description: true } } }
            });
            if (!reservation) {
                throw new ReservationError('NOT_FOUND', 'Reservation not found');
            }

            //48h rule on the current slot
            if (reservation.slot.date_time_start.getTime() - Date.now() < MODIFICATION_CUTOFF_MS) {
                throw new ReservationError('TOO_LATE', 'Reservation can be changed only up to 48h before the slot starts');
            }

            //if the request doesn't change anything it does nothing 
            const slotChanged = slotId !== reservation.slot_id;
            const peopleChanged = people !== reservation.people;
            const key = list => JSON.stringify(list.map(r => [r.allergies, r.description]).sort());
            const requirementsChanged = key(requirements) !== key(reservation.reservation_requirement);

            if (!slotChanged && !peopleChanged && !requirementsChanged) {
                return { changed: false };
            }

            //tables assignment is modified only if the slot or the party size changes
            if (slotChanged) {
                await this.moveToSlot(tx, reservation, slotId, people);
            } else if (people < reservation.people) {
                await this.shrinkParty(tx, reservation.reservation_table, reservation.people - people);
            } else if (people > reservation.people) {
                await this.growParty(tx, reservation, people);
            }

            //reservation_id stays the same
            await tx.reservation.update({
                where: { reservation_id: reservationId },
                data: {
                    slot_id: slotId,
                    people,
                    has_allergies: requirements.some(r => r.allergies),
                    reservation_requirement: { deleteMany: {}, create: toRequirementRows(requirements) }
                }
            });

            return { changed: true };
        }, concurrentBooking);
    }

    // MH-13: employees may modify any reservation (including temporary contacts) before the slot starts.
    static async getEmployeeEditableReservation(tx, reservationId) {
        const reservation = await tx.reservation.findUnique({
            where: { reservation_id: reservationId },
            include: {
                slot: true,
                reservation_table: true,
                reservation_requirement: { select: { allergies: true, description: true } }
            }
        });
        if (!reservation) {
            throw new ReservationError('NOT_FOUND', 'Reservation not found');
        }
        checkEmployeeModificationTime(reservation.slot);
        return reservation;
    }

    // MH-13: replace the complete table allocation of one reservation within its current slot.
    static async rearrangePeople(reservationId, tables) {
        return runSerializable(async tx => {
            const reservation = await this.getEmployeeEditableReservation(tx, reservationId);
            if (tables.reduce((sum, t) => sum + t.seats_reserved, 0) !== reservation.people) {
                throw new ReservationError('INVALID_ALLOCATION', 'Allocated seats must equal the reservation party size');
            }

            const tableIds = tables.map(t => t.table_id);
            const slotTables = await tx.slot_table.findMany({
                where: { slot_id: reservation.slot_id, table_id: { in: tableIds } },
                select: { table_id: true }
            });
            if (slotTables.length !== tableIds.length) {
                const tableCount = await tx.table.count({ where: { table_id: { in: tableIds } } });
                if (tableCount !== tableIds.length) {
                    throw new ReservationError('TABLE_NOT_FOUND', 'One or more tables do not exist');
                }
                throw new ReservationError('INVALID_ALLOCATION', 'Every table must be assigned to the reservation slot');
            }

            if (allocationKey(tables) === allocationKey(reservation.reservation_table)) {
                return { changed: false };
            }

            // Release only this party's seats in the transaction snapshot; any failure rolls back cleanly.
            await tx.reservation_table.deleteMany({ where: { reservation_id: reservationId } });
            const availability = await this.checkAvailability(reservation.slot_id, reservation.people, tx);
            const freeSeats = new Map(availability.availableTables.map(t => [t.table_id, t.remainingSeats]));
            if (!availability.available || tables.some(t => t.seats_reserved > (freeSeats.get(t.table_id) ?? 0))) {
                throw new ReservationError('INSUFFICIENT_SEATS', 'Insufficient seats available on the requested tables');
            }

            checkEmployeeModificationTime(reservation.slot);
            await tx.reservation_table.createMany({
                data: tables.map(t => ({
                    id: crypto.randomUUID(),
                    reservation_id: reservationId,
                    table_id: t.table_id,
                    seats_reserved: t.seats_reserved
                }))
            });
            return { changed: true };
        }, concurrentBooking);
    }

    // MH-13: set the new total party size (decreases are rejected; equal total is a no-op).
    static async addPeople(reservationId, people) {
        return runSerializable(async tx => {
            const reservation = await this.getEmployeeEditableReservation(tx, reservationId);
            if (people < reservation.people) {
                throw new ReservationError('INVALID_PEOPLE', 'The new party size cannot be smaller than the current party size');
            }
            if (people === reservation.people) {
                return { changed: false };
            }

            await this.growParty(tx, reservation, people);
            checkEmployeeModificationTime(reservation.slot);
            await tx.reservation.update({
                where: { reservation_id: reservationId },
                data: { people }
            });
            return { changed: true };
        }, concurrentBooking);
    }

    // MH-13: replace all dietary requirements and keep has_allergies consistent atomically.
    static async updateRequirements(reservationId, requirements) {
        return runSerializable(async tx => {
            const reservation = await this.getEmployeeEditableReservation(tx, reservationId);
            if (requirements.length > reservation.people) {
                throw new ReservationError('INVALID_REQUIREMENTS', 'Requirements cannot contain more items than the party size');
            }
            if (employeeRequirementsKey(requirements) === employeeRequirementsKey(reservation.reservation_requirement)) {
                return { changed: false };
            }

            checkEmployeeModificationTime(reservation.slot);
            await tx.reservation.update({
                where: { reservation_id: reservationId },
                data: {
                    has_allergies: requirements.some(r => r.allergies),
                    reservation_requirement: { deleteMany: {}, create: toRequirementRows(requirements) }
                }
            });
            return { changed: true };
        }, concurrentBooking);
    }

    //Change booking --> moves the reservation to another slot: tables are assigned from scratch
    static async moveToSlot(tx, reservation, slotId, people) {
        const newSlot = await tx.slot.findUnique({ where: { slot_id: slotId } });
        if (!newSlot) {
            throw new ReservationError('SLOT_NOT_FOUND', 'Slot not found');
        }

        if (newSlot.date_time_start.getTime() - Date.now() < BOOKING_CUTOFF_MS) {
            throw new ReservationError('TOO_LATE', 'Reservations must be made at least 2 hours before the slot starts');
        }

        //only one booking per time slot rule
        const otherBooking = await tx.reservation.findFirst({
            where: {
                slot_id: slotId,
                user_id: reservation.user_id,
                reservation_id: { not: reservation.reservation_id }
            }
        });
        if (otherBooking) {
            throw new ReservationError('ALREADY_BOOKED', 'You already have a reservation for this time slot');
        }

        await tx.reservation_table.deleteMany({ where: { reservation_id: reservation.reservation_id } });
        await this.assignAndSaveTables(tx, reservation.reservation_id, slotId, people);
    }

    //Change booking --> smaller party in the same slot
    //keep the tables and removes occupied seats starting from the table with the least seats of that party 
    //a table left with 0 seats is released
    static async shrinkParty(tx, rows, seatsToRemove) {
        const ordered = [...rows].sort((a, b) => a.seats_reserved - b.seats_reserved);
        for (const row of ordered) {
            if (seatsToRemove === 0) break;
            const removed = Math.min(row.seats_reserved, seatsToRemove);
            seatsToRemove -= removed;
            if (removed === row.seats_reserved) {
                await tx.reservation_table.delete({ where: { id: row.id } });
            } else {
                await tx.reservation_table.update({
                    where: { id: row.id },
                    data: { seats_reserved: row.seats_reserved - removed }
                });
            }
        }
    }

    //Change booking --> bigger party in the same slot
    //uses free seats of the party's table first, if not enough free, whole party is reassigned
    static async growParty(tx, reservation, people) {
        const extraSeats = people - reservation.people;

        //if there aren't enough free seats for the extra people, the party cannot be seated
        const availability = await this.checkAvailability(reservation.slot_id, extraSeats, tx);
        if (!availability.available) {
            throw new ReservationError('INSUFFICIENT_SEATS', 'Insufficient seats available for this party size');
        }

        const ownRows = new Map(reservation.reservation_table.map(rt => [rt.table_id, rt]));
        const ownFreeTables = availability.availableTables
            .filter(t => ownRows.has(t.table_id))
            .sort((a, b) => b.remainingSeats - a.remainingSeats);
        const freeOnOwnTables = ownFreeTables.reduce((sum, t) => sum + t.remainingSeats, 0);

        if (freeOnOwnTables >= extraSeats) {
            //enough free seats on the party's tables, assign them first
            let left = extraSeats;
            for (const table of ownFreeTables) {
                if (left === 0) break;
                const row = ownRows.get(table.table_id);
                const added = Math.min(left, table.remainingSeats);
                await tx.reservation_table.update({
                    where: { id: row.id },
                    data: { seats_reserved: row.seats_reserved + added }
                });
                left -= added;
            }
            return;
        }

        //not enough free seats on the party's tables, reassign the whole party
        await tx.reservation_table.deleteMany({ where: { reservation_id: reservation.reservation_id } });
        await this.assignAndSaveTables(tx, reservation.reservation_id, reservation.slot_id, people);
    }

    //assign tables with the book a table logic and saves them
    //must be called inside a transaction
    static async assignAndSaveTables(tx, reservationId, slotId, people) {
        const availability = await this.checkAvailability(slotId, people, tx);
        const assignments = availability.available && assignTables(availability.availableTables, people);
        if (!assignments) {
            throw new ReservationError('INSUFFICIENT_SEATS', 'Insufficient seats available for this party size');
        }

        await tx.reservation_table.createMany({
            data: assignments.map(a => ({
                id: crypto.randomUUID(),
                reservation_id: reservationId,
                table_id: a.table_id,
                seats_reserved: a.seats_reserved
            }))
        });
    }

    // Details shown in the booking confirmation (MH-03): reservation, slot, hiker and tables.
    // Returns null if the reservation does not exist
    static async getReservationDetails(reservationId) {
        const reservation = await prisma.reservation.findUnique({
            where: { reservation_id: reservationId },
            include: {
                slot: true,
                user: { select: { user_id: true, name: true, surname: true, email: true } },
                reservation_table: { include: { table: true } },
                reservation_requirement: { select: { allergies: true, description: true } }
            }
        });
        if (!reservation) {
            return null;
        }

        return formatReservation(reservation);
    }

    // Future reservations of all the hikers, for the staff
    static async getStaffReservations() {
        const reservations = await prisma.reservation.findMany({
            where: { slot: { date_time_start: { gte: new Date() } } },
            include: STAFF_RESERVATION_INCLUDE,
            orderBy: [{ slot: { date_time_start: 'asc' } }, { reservation_id: 'asc' }]
        });

        return reservations.map(formatStaffReservation);
    }

    // Returns null if the reservation does not exist
    static async getStaffReservationDetails(reservationId) {
        const reservation = await prisma.reservation.findUnique({
            where: { reservation_id: reservationId },
            include: STAFF_RESERVATION_INCLUDE
        });

        return reservation ? formatStaffReservation(reservation) : null;
    }

    static async getActiveReservationsForUser(userId) {
        const now = new Date();

        const reservations = await prisma.reservation.findMany({
            where: {
                user_id: userId,
                slot: {
                    date_time_start: { gte: now }
                }
            },
            include: {
                slot: true,
                user: { select: { user_id: true, name: true, surname: true, email: true } },
                reservation_table: { include: { table: true } },
                reservation_requirement: { select: { allergies: true, description: true }, orderBy: REQUIREMENTS_ORDER }
            }
        });

        return reservations;
    }

    static async deleteReservation(reservationId, userId) {
        return prisma.$transaction(async tx => {
            const reservation = await tx.reservation.findFirst({
                where: { reservation_id: reservationId, user_id: userId },
                include: { slot: true }
            });

            if (!reservation) {
                throw new ReservationError('NOT_FOUND', 'Reservation not found');
            }

            if (reservation.slot.date_time_start.getTime() <= Date.now()) {
                throw new ReservationError('TOO_LATE', 'Cannot delete a reservation already started or in the past');
            }

            // No need to delete reservation_requirement rows explicitly, as they are set to cascade on delete in the schema.
            await tx.reservation_table.deleteMany({
                where: { reservation_id: reservationId }
            });
            await tx.reservation.delete({
                where: { reservation_id: reservationId }
            });
        });
    }
}

export default ReservationDAO;
