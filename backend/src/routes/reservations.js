import { Router } from 'express'
import { body, param, query } from 'express-validator';

import ReservationDAO, { ReservationError } from '../dao/ReservationDAO.js';
import { sendReservationConfirmation } from '../services/reservationConfirmation.js';
import { sendReservationUpdate } from '../services/reservationUpdate.js';
import validateRequest from '../middlewares/validateParams.js';
import { isLoggedIn, isHiker, isEmployee, isStaff } from '../middlewares/auth.js';


const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_REQUIREMENTS_LENGTH = 500;

//party requirements: list of { allergies, description }; null/missing --> [], invalid --> undefined
const parseRequirements = (value) => {
    if (value == null)
        return [];
    if (!Array.isArray(value))
        return undefined;
    const parsed = [];
    for (const item of value) {
        if (item === null || typeof item !== 'object' || Array.isArray(item)) return undefined;
        if (typeof item.allergies !== 'boolean' || typeof item.description !== 'string') return undefined;
        const description = item.description.trim();
        if (!description || description.length > MAX_REQUIREMENTS_LENGTH) return undefined;
        parsed.push({ allergies: item.allergies, description });
    }
    return parsed;
}

//HTTP status of each reservation error code
const RESERVATION_ERROR_STATUS = {
    NOT_FOUND: 404,
    SLOT_NOT_FOUND: 404,
    TABLE_NOT_FOUND: 404,
    TOO_LATE: 400,
    INSUFFICIENT_SEATS: 400,
    INVALID_ALLOCATION: 400,
    INVALID_PEOPLE: 400,
    INVALID_REQUIREMENTS: 422,
    ALREADY_BOOKED: 409,
    CONCURRENT_UPDATE: 409,
}

// Sends the booking confirmation (MH-03). Returns false instead of throwing when the
// email cannot be sent: the reservation is already saved and must not fail because of it
const sendConfirmation = async (reservationId, kind = 'created') => {
    try {
        const details = await ReservationDAO.getReservationDetails(reservationId);
        await sendReservationConfirmation(details, kind);
        return true;
    } catch (error) {
        console.error(`Confirmation email for reservation ${reservationId} not sent:`, error);
        return false;
    }
};

// Reservation of the logged hiker, or null if it does not exist or belongs to someone else
// (in both cases the client gets a 404, so it cannot find out the reservations of others)
const getOwnReservation = async (req) => {
    const details = await ReservationDAO.getReservationDetails(req.params.reservationId);
    if (!details || details.hiker.user_id !== req.user.user_id) {
        return null;
    }
    return details;
};

// MH-13 / MH-14: return updated reservation details and notify the hiker after a real change.
// confirmation_sent tells whether the hiker got the email (as in the hiker's own change, MH-06)
const sendEmployeeModificationResponse = async (res, reservationId, changed, previousDetails = null) => {
    const details = await ReservationDAO.getReservationDetails(reservationId);
    const confirmationSent = changed ? await sendReservationUpdate(previousDetails, details) : false;
    return res.status(200).json({ ...details, changed, confirmation_sent: confirmationSent });
};

const handleEmployeeModificationError = (error, res) => {
    if (error instanceof ReservationError) {
        return res.status(RESERVATION_ERROR_STATUS[error.code] ?? 500).json({ error: error.message });
    }
    if (error.message === 'No tables are assigned to this slot yet.') {
        return res.status(400).json({ error: error.message });
    }
    return res.status(500).json({ error: error.message });
};

// MH-13: replace the complete table allocation of one reservation within its slot.
router.put('/reservations/:reservationId/tables', isEmployee, async (req, res) => {
    try {
        const { reservationId } = req.params;
        if (!UUID_REGEX.test(reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }
        const tables = req.body?.tables;
        if (!Array.isArray(tables) || tables.length === 0 || tables.some(t =>
            t === null || typeof t !== 'object' || Array.isArray(t) ||
            typeof t.table_id !== 'string' || !UUID_REGEX.test(t.table_id) ||
            !Number.isSafeInteger(t.seats_reserved) || t.seats_reserved <= 0
        )) {
            return res.status(422).json({ errors: [{ field: 'tables', message: 'tables must be a non-empty list of table_id UUIDs and positive integer seats_reserved' }] });
        }
        const allocation = tables.map(t => ({ table_id: t.table_id.toLowerCase(), seats_reserved: t.seats_reserved }));
        if (new Set(allocation.map(t => t.table_id)).size !== allocation.length) {
            return res.status(422).json({ errors: [{ field: 'tables', message: 'Table IDs must be unique' }] });
        }

        const previousDetails = await ReservationDAO.getReservationDetails(reservationId);
        const { changed } = await ReservationDAO.rearrangePeople(reservationId, allocation);
        return await sendEmployeeModificationResponse(res, reservationId, changed, previousDetails);
    } catch (error) {
        return handleEmployeeModificationError(error, res);
    }
});

// MH-13: set the new total party size (JSON integer only; decreases are rejected by the DAO).
router.put('/reservations/:reservationId/people', isEmployee, async (req, res) => {
    try {
        const { reservationId } = req.params;
        if (!UUID_REGEX.test(reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }
        const people = req.body?.people;
        if (!Number.isSafeInteger(people) || people <= 0) {
            return res.status(422).json({ errors: [{ field: 'people', message: 'people must be a positive integer' }] });
        }

        const previousDetails = await ReservationDAO.getReservationDetails(reservationId);
        const { changed } = await ReservationDAO.addPeople(reservationId, people);
        return await sendEmployeeModificationResponse(res, reservationId, changed, previousDetails);
    } catch (error) {
        return handleEmployeeModificationError(error, res);
    }
});

// MH-13: replace all dietary requirements and allergies; explicit null or [] clears the list.
router.put('/reservations/:reservationId/requirements', isEmployee, async (req, res) => {
    try {
        const { reservationId } = req.params;
        if (!UUID_REGEX.test(reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }
        const value = req.body?.requirements;
        const requirements = value === undefined ? undefined : parseRequirements(value);
        if (requirements === undefined) {
            return res.status(422).json({ errors: [{ field: 'requirements', message: `requirements is required and must be null or a list of boolean allergies and non-empty descriptions of at most ${MAX_REQUIREMENTS_LENGTH} characters` }] });
        }

        const previousDetails = await ReservationDAO.getReservationDetails(reservationId);
        const { changed } = await ReservationDAO.updateRequirements(reservationId, requirements);
        return await sendEmployeeModificationResponse(res, reservationId, changed, previousDetails);
    } catch (error) {
        return handleEmployeeModificationError(error, res);
    }
});

router.get('/slots/:slotId/availability', async (req, res) => {
    try {
        const { slotId } = req.params;
        const partySize = Number(req.query.partySize);

        if (!UUID_REGEX.test(slotId)) {
            return res.status(422).json({ errors: [{ field: 'slotId', message: 'slotId must be a valid UUID' }] });
        }

        if (!Number.isInteger(partySize) || partySize <= 0) {
            return res.status(422).json({ errors: [{ field: 'partySize', message: 'partySize must be a positive integer' }] });
        }

        const availability = await ReservationDAO.checkAvailability(slotId, partySize);

        if (!availability.available) {
            return res.status(400).json({ error: "Insufficient seats available for this party size" });
        }

        res.status(200).json(availability);
    } catch (error) {
        if (error.message === "Slot not found" || error.message === "No tables are assigned to this slot yet.") {
            return res.status(404).json({ error: error.message });
        }
        res.status(500).json({ error: error.message });
    }
});

// Only hikers can book a table (requirement of MH-01)
router.post('/slots/:slotId/reservations', isHiker, async (req, res) => {
    try {
        const { slotId } = req.params;
        const people = Number(req.body.people);

        if (!UUID_REGEX.test(slotId)) {
            return res.status(422).json({ errors: [{ field: 'slotId', message: 'slotId must be a valid UUID' }] });
        }

        if (!Number.isInteger(people) || people <= 0) {
            return res.status(422).json({ errors: [{ field: 'people', message: 'people must be a positive integer' }] });
        }

        // Optional requirements of the party: one entry per subset of the party, each with an allergies flag
        const requirements = parseRequirements(req.body.requirements);
        if (requirements === undefined || requirements.length > people) {
            return res.status(422).json({ errors: [{ field: 'requirements', message: `requirements must be a list of at most ${people} items, each with a boolean allergies and a non-empty description of at most ${MAX_REQUIREMENTS_LENGTH} characters` }] });
        }


        const newReservation = await ReservationDAO.saveReservation(req.user.user_id, slotId, people, requirements);

        // MH-03: the hiker receives a confirmation email with the details of the booking
        const confirmationSent = await sendConfirmation(newReservation.reservation_id);

        res.status(201).json({ ...newReservation, confirmation_sent: confirmationSent });
    } catch (error) {
        if (error.message === "Slot not found") {
            return res.status(404).json({ error: error.message });
        }
        if (
            error.message === "You already have a reservation for this time slot" ||
            error.message === "The slot is being booked by other hikers, please try again"
        ) {
            return res.status(409).json({ error: error.message });
        }
        if (
            error.message === "Insufficient seats available for this party size" ||
            error.message === "Reservations must be made at least 2 hours before the slot starts" ||
            error.message === "No tables are assigned to this slot yet."
        ) {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({ error: error.message });
    }
});

// MH-07: book for a registered hiker or a temporary contact, without changing accounts.
router.post('/slots/:slotId/reservations/for-hiker', isEmployee, async (req, res) => {
    try {
        const { slotId } = req.params;
        const input = req.body ?? {};
        const people = Number(input.people);
        const userId = input.user_id ?? null;
        let temporaryName = input.temporary_name ?? null;
        let temporaryPhone = input.temporary_phone ?? null;

        if (!UUID_REGEX.test(slotId)) {
            return res.status(422).json({ errors: [{ field: 'slotId', message: 'slotId must be a valid UUID' }] });
        }
        if (!['number', 'string'].includes(typeof input.people) || !Number.isSafeInteger(people) || people <= 0) {
            return res.status(422).json({ errors: [{ field: 'people', message: 'people must be a positive integer' }] });
        }

        if (userId !== null) {
            if (typeof userId !== 'string' || !UUID_REGEX.test(userId)) {
                return res.status(422).json({ errors: [{ field: 'user_id', message: 'user_id must be a valid UUID' }] });
            }
            if (temporaryName !== null || temporaryPhone !== null) {
                return res.status(422).json({ errors: [{ field: 'user_id', message: 'Provide either user_id or temporary contact details, not both' }] });
            }
        } else {
            if (typeof temporaryName !== 'string' || !temporaryName.trim()) {
                return res.status(422).json({ errors: [{ field: 'temporary_name', message: 'temporary_name is required when user_id is not provided' }] });
            }
            temporaryName = temporaryName.trim();
            if (temporaryPhone !== null) {
                if (typeof temporaryPhone !== 'string') {
                    return res.status(422).json({ errors: [{ field: 'temporary_phone', message: 'Phone number is not valid' }] });
                }
                temporaryPhone = temporaryPhone.trim() || null;
                if (temporaryPhone !== null && !/^\+?[0-9 ]{6,20}$/.test(temporaryPhone)) {
                    return res.status(422).json({ errors: [{ field: 'temporary_phone', message: 'Phone number is not valid' }] });
                }
            }
        }

        // Optional requirements of the party: one entry per subset of the party, each with an allergies flag
        const requirements = parseRequirements(req.body.requirements);
        if (requirements === undefined || requirements.length > people) {
            return res.status(422).json({ errors: [{ field: 'requirements', message: `requirements must be a list of at most ${people} items, each with a boolean allergies and a non-empty description of at most ${MAX_REQUIREMENTS_LENGTH} characters` }] });
        }

        const reservation = await ReservationDAO.saveEmployeeReservation({
            slotId, people, userId, temporaryName, temporaryPhone, requirements
        });
        res.status(201).json(reservation);
    } catch (error) {
        if (error.message === "Slot not found" || error.message === "Hiker not found") {
            return res.status(404).json({ error: error.message });
        }
        if (
            error.message === "You already have a reservation for this time slot" ||
            error.message === "The slot is being booked by other hikers, please try again"
        ) {
            return res.status(409).json({ error: error.message });
        }
        if (
            error.message === "Insufficient seats available for this party size" ||
            error.message === "Reservations must be made before the slot starts" ||
            error.message === "No tables are assigned to this slot yet."
        ) {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({ error: error.message });
    }
});

// GET /api/reservations
// Future reservations of all the hikers, only for the staff
router.get('/reservations', isStaff, async (req, res) => {
    try {
        const reservations = await ReservationDAO.getStaffReservations();
        res.status(200).json(reservations);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/reservations/staff/:reservationId
// Details of any reservation, only for the staff
router.get('/reservations/staff/:reservationId', isStaff, async (req, res) => {
    try {
        if (!UUID_REGEX.test(req.params.reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }

        const details = await ReservationDAO.getStaffReservationDetails(req.params.reservationId);
        if (!details) {
            return res.status(404).json({ error: "Reservation not found" });
        }

        res.status(200).json(details);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// GET /api/reservations/:reservationId
// Details of the booking confirmation (MH-03), only for the hiker who made the reservation
router.get('/reservations/:reservationId', isHiker, async (req, res) => {
    try {
        if (!UUID_REGEX.test(req.params.reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }

        const details = await getOwnReservation(req);
        if (!details) {
            return res.status(404).json({ error: "Reservation not found" });
        }

        res.status(200).json(details);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

//PUT /api/reservations/:reservationId
//changes slot, party size and requirements of a reservation of a logged hiker
//allowed up to 48h before the slot starts
//full new state is sent (All fields are required, requirement field can be null)
router.put('/reservations/:reservationId', isHiker, async (req, res) => {
    try {
        const { reservationId } = req.params;
        const slotId = typeof req.body.slot_id === 'string' ? req.body.slot_id.toLowerCase() : req.body.slot_id;
        const people = Number(req.body.people);
        const requirements = req.body.requirements === undefined ? undefined : parseRequirements(req.body.requirements);

        const errors = [];
        if (!UUID_REGEX.test(reservationId)) {
            errors.push({ field: 'reservationId', message: 'reservationId must be a valid UUID' });
        }

        if (typeof slotId !== 'string' || !UUID_REGEX.test(slotId)) {
            errors.push({ field: 'slot_id', message: 'slot_id must be a valid UUID' });
        }
        if (!Number.isInteger(people) || people <= 0) {
            errors.push({ field: 'people', message: 'people must be a positive integer' });
        }
        if (requirements === undefined || (Number.isInteger(people) && requirements.length > people)) {
            errors.push({ field: 'requirements', message: `requirements must be null or a list of at most people items, each with a boolean allergies and a non-empty description of at most ${MAX_REQUIREMENTS_LENGTH} characters` });
        }

        if (errors.length) {
            return res.status(422).json({ errors });
        }

        const { changed } = await ReservationDAO.updateReservation(
            reservationId, req.user.user_id, { slotId, people, requirements }
        );

        //hiker receives an email only if something actually changed
        const confirmationSent = changed ? await sendConfirmation(reservationId, 'modified') : false;

        const details = await ReservationDAO.getReservationDetails(reservationId);
        res.status(200).json({ ...details, changed, confirmation_sent: confirmationSent });
    } catch (error) {
        if (error instanceof ReservationError) {
            return res.status(RESERVATION_ERROR_STATUS[error.code] ?? 500).json({ error: error.message });
        }
        // Thrown by checkAvailability when moving to a slot without tables
        if (error.message === "No tables are assigned to this slot yet.") {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({ error: error.message });
    }
});


// POST /api/reservations/:reservationId/confirmation
// Sends the confirmation email again (e.g. if it was not sent at booking time, see confirmation_sent)
router.post('/reservations/:reservationId/confirmation', isHiker, async (req, res) => {
    try {
        if (!UUID_REGEX.test(req.params.reservationId)) {
            return res.status(422).json({ errors: [{ field: 'reservationId', message: 'reservationId must be a valid UUID' }] });
        }

        const details = await getOwnReservation(req);
        if (!details) {
            return res.status(404).json({ error: "Reservation not found" });
        }

        try {
            await sendReservationConfirmation(details);
        } catch (error) {
            console.error(`Confirmation email for reservation ${details.reservation_id} not sent:`, error);
            return res.status(500).json({ error: "Failed to send the confirmation email" });
        }

        res.status(200).json({ message: `Confirmation email sent to ${details.hiker.email}` });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

router.get('/reservations/user/active', isHiker, async (req, res) => {
    try {
        const reservations = await ReservationDAO.getActiveReservationsForUser(req.user.user_id);
        res.status(200).json(reservations);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// DELETE /api/reservations/:reservationId
// Deletes a reservation of the logged hiker
router.delete('/reservations/:reservationId', isHiker, param('reservationId').isUUID().withMessage('reservationId must be a valid UUID'), validateRequest, async (req, res) => {
    try {
        const { reservationId } = req.params;

        await ReservationDAO.deleteReservation(reservationId, req.user.user_id);

        res.status(200).json({ message: "Reservation deleted successfully" });
    } catch (error) {
        if (error instanceof ReservationError) {
            return res.status(RESERVATION_ERROR_STATUS[error.code] ?? 500).json({ error: error.message });
        }

        res.status(500).json({ error: error.message });
    }
});

export default router;
