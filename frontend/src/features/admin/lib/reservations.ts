import type {ReservationContact} from "../../../types";
import type {BookingHiker} from "../components/reservations/ui";

// Reservations have no number, so the start of their id stands in for it: "#3F2A9C"
export const shortId = (reservationId: string) =>
  `#${reservationId.slice(0, 6).toUpperCase()}`;

// The person a reservation is for, in the shape of the "Booking for" bar
export const bookingHikerOf = (r: ReservationContact): BookingHiker =>
  r.hiker
    ? {kind: "registered", ...r.hiker}
    : {
        kind: "temporary",
        name: r.temporary_name ?? "Unknown guest",
        surname: "",
        phone: r.temporary_phone,
      };

// Name and contact details, for the list and the search
export const contactOf = (r: ReservationContact) => {
  const h = bookingHikerOf(r);
  const name = `${h.name} ${h.surname}`.trim();
  const detail =
    h.kind === "registered" ? h.email : (h.phone ?? "Temporary hiker");
  // every contact detail, for the "Booking for" bar
  const details =
    h.kind === "registered"
      ? [h.email, h.phone].filter((d): d is string => !!d)
      : [h.phone, "(Temporary Hiker)"].filter((d): d is string => !!d);
  const searchable = [
    name,
    h.kind === "registered" ? h.email : "",
    h.phone ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return {name, detail, details, searchable};
};

// "T01 (3), T05 (2)"
export const tablesLabel = (
  tables: {number: string; seats_reserved: number}[],
) => tables.map((t) => `${t.number} (${t.seats_reserved})`).join(", ");
