import {request} from "./client";
import type {
  BookableSlot,
  EmployeeChangeResult,
  PartyRequirement,
  Reservation,
  ReservationDetails,
  ReservationUpdate,
  SlotAvailability,
  StaffBookingInput,
  StaffReservation,
  TableAllocation,
} from "../types";

// The backend leaves out slots that start in less than 2 hours
export const getBookableSlots = (from: Date, to: Date, partySize: number) => {
  const params = new URLSearchParams({
    partySize: String(partySize),
    from: from.toISOString(),
    to: to.toISOString(),
  });
  return request<BookableSlot[]>(`/api/slots/available?${params}`);
};

// MH-04: whether the party fits in the slot. Public, answers 400 when there is no room
export const getSlotAvailability = (slotId: string, partySize: number) =>
  request<SlotAvailability>(
    `/api/slots/${slotId}/availability?${new URLSearchParams({partySize: String(partySize)})}`,
  );

// book a table for the logged-in hiker; the backend picks the tables
// and sends the confirmation email (MH-03)
export const bookTable = (
  slotId: string,
  people: number,
  requirements: PartyRequirement[] = [],
) =>
  request<Reservation>(`/api/slots/${slotId}/reservations`, "POST", {
    people,
    requirements,
  });

// MH-07: an employee books for a registered hiker or a temporary contact.
// Employees can book until the slot starts (no 2-hour cutoff)
export const bookForHiker = (slotId: string, data: StaffBookingInput) =>
  request<Reservation>(
    `/api/slots/${slotId}/reservations/for-hiker`,
    "POST",
    data,
  );

// GET /api/reservations/user/active answers with the database rows as they are
type ActiveReservationRow = {
  reservation_id: string;
  people: number;
  has_allergies: boolean;
  slot: ReservationDetails["slot"];
  reservation_requirement: PartyRequirement[];
  reservation_table: {
    table_id: string;
    seats_reserved: number;
    table: {number: string};
  }[];
};

// Bookings of the logged-in hiker whose slot has not started yet, any order,
// in the same shape as the details of a single booking
export const getMyReservations = async (): Promise<ReservationDetails[]> => {
  const rows = await request<ActiveReservationRow[]>(
    "/api/reservations/user/active",
  );
  return rows.map((r) => ({
    reservation_id: r.reservation_id,
    people: r.people,
    has_allergies: r.has_allergies,
    requirements: r.reservation_requirement,
    slot: {
      slot_id: r.slot.slot_id,
      date_time_start: r.slot.date_time_start,
      date_time_end: r.slot.date_time_end,
    },
    tables: r.reservation_table.map((rt) => ({
      table_id: rt.table_id,
      number: rt.table.number,
      seats_reserved: rt.seats_reserved,
    })),
  }));
};

export const getReservation = (reservationId: string) =>
  request<ReservationDetails>(`/api/reservations/${reservationId}`);

// MH-06 (feat/backend-change-booking): slot, party size and requirements together,
// allowed up to 48h before the meal. The backend re-checks availability
export const updateReservation = (
  reservationId: string,
  data: ReservationUpdate,
) =>
  request<ReservationDetails>(
    `/api/reservations/${reservationId}`,
    "PUT",
    data,
  );

// MH-08: cancels a booking of the logged-in hiker; the backend refuses slots already started
export const cancelReservation = (reservationId: string) =>
  request<void>(`/api/reservations/${reservationId}`, "DELETE");

/*** MH-13: an employee changes a reservation ***/

// every reservation of a slot, with who it is for. GET /api/reservations answers
// with the future reservations of all the slots, so the slot is picked here
export const getSlotReservations = async (slotId: string) => {
  const all = await request<StaffReservation[]>("/api/reservations");
  return all.filter((r) => r.slot.slot_id === slotId);
};

// one reservation, with who it is for
export const getStaffReservation = (reservationId: string) =>
  request<StaffReservation>(`/api/reservations/staff/${reservationId}`);

// new total party size; the backend refuses a smaller party and seats the new people
export const setReservationPeople = (reservationId: string, people: number) =>
  request<EmployeeChangeResult>(
    `/api/reservations/${reservationId}/people`,
    "PUT",
    {people},
  );

// the complete new table allocation; the seats must add up to the party size
export const setReservationTables = (
  reservationId: string,
  tables: TableAllocation[],
) =>
  request<EmployeeChangeResult>(
    `/api/reservations/${reservationId}/tables`,
    "PUT",
    {tables},
  );

// replaces every dietary requirement, [] clears them
export const setReservationRequirements = (
  reservationId: string,
  requirements: PartyRequirement[],
) =>
  request<EmployeeChangeResult>(
    `/api/reservations/${reservationId}/requirements`,
    "PUT",
    {requirements},
  );
