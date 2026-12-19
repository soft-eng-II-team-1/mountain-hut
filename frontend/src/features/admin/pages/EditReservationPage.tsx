import {useEffect, useRef, useState} from "react";
import {useLocation, useNavigate, useParams} from "react-router";
import {getSlot} from "../../../api/slots";
import {
  getSlotAvailability,
  getStaffReservation,
  setReservationPeople,
  setReservationRequirements,
  setReservationTables,
} from "../../../api/reservations";
import {ApiError} from "../../../api/client";
import {toast} from "../../../components/popup";
import {formatDate, formatTime, mealOf} from "../../../lib/slotTime";
import type {
  EmployeeChangeResult,
  PartyRequirement,
  Slot,
  StaffReservation,
  TableAllocation,
} from "../../../types";
import RequirementRow from "../../booking/components/RequirementRow";
import PageHeader from "../components/PageHeader";
import Card from "../components/reservations/Card";
import {
  inputClass,
  outlineButton,
  primaryButton,
} from "../components/reservations/ui";
import {contactOf, shortId} from "../lib/reservations";

const stepClass =
  "flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md border border-gray-400 bg-white text-lg transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50";

type RequirementDraft = PartyRequirement & {key: number};

// a table of the slot and how many seats this party could use on it:
// the free ones plus the ones the party already has
type TableOption = {table_id: string; number: string; seats: number; usable: number};

type Loaded = {
  reservation: StaffReservation;
  slot: Slot;
  tables: TableOption[];
};

// seats per table id
type Allocation = Map<string, number>;

const allocationOf = (tables: TableAllocation[]): Allocation =>
  new Map(tables.map((t) => [t.table_id, t.seats_reserved]));

// fills the chosen tables in order until the whole party is seated
const fill = (chosen: TableOption[], guests: number): Allocation => {
  const out: Allocation = new Map();
  let left = guests;
  for (const t of chosen) {
    const seats = Math.min(left, t.usable);
    out.set(t.table_id, seats);
    left -= seats;
  }
  return out;
};

const sameAllocation = (a: Allocation, b: Allocation) => {
  const used = (m: Allocation) =>
    [...m].filter(([, n]) => n > 0).sort(([x], [y]) => x.localeCompare(y));
  return JSON.stringify(used(a)) === JSON.stringify(used(b));
};

const requirementsKey = (rs: PartyRequirement[]) =>
  JSON.stringify(
    rs
      .map((r) => [r.allergies, r.description.trim()] as const)
      .sort((a, b) => String(a).localeCompare(String(b))),
  );

async function load(reservationId: string): Promise<Loaded> {
  const reservation = await getStaffReservation(reservationId);
  const slotId = reservation.slot.slot_id;
  const [slot, free] = await Promise.all([
    getSlot(slotId),
    // the backend answers 400 when the slot has no free seat at all
    getSlotAvailability(slotId, 1).catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 400) return null;
      throw err;
    }),
  ]);
  const freeSeats = new Map<string, number>(
    (free?.availableTables ?? []).map((t) => [t.table_id, t.remainingSeats]),
  );
  const own = allocationOf(reservation.tables);
  const tables = slot.tables.map((t) => ({
    ...t,
    usable: Math.min(
      t.seats,
      (freeSeats.get(t.table_id) ?? 0) + (own.get(t.table_id) ?? 0),
    ),
  }));
  return {reservation, slot, tables};
}

// MH-13: an employee changes a reservation for last minute issues:
// more guests, other tables, dietary requirements and allergies
export default function EditReservationPage() {
  const {reservationId = ""} = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const backTo = `/admin/reservations${(location.state as {backTo?: string} | null)?.backTo ?? ""}`;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [guests, setGuests] = useState(1);
  const [allocation, setAllocation] = useState<Allocation>(new Map());
  const [requirements, setRequirements] = useState<RequirementDraft[]>([]);
  const [addedKey, setAddedKey] = useState<number | null>(null);
  const nextKey = useRef(0);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  // when the page opened, to tell whether the meal has started
  const [now] = useState(() => Date.now());

  // puts the form back to what is saved
  const reset = (data: Loaded) => {
    setLoaded(data);
    setGuests(data.reservation.people);
    setAllocation(allocationOf(data.reservation.tables));
    setRequirements(
      data.reservation.requirements.map((r) => ({...r, key: nextKey.current++})),
    );
    setShowErrors(false);
  };

  useEffect(() => {
    let cancelled = false;
    load(reservationId)
      .then((data) => !cancelled && reset(data))
      .catch((err: Error) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, [reservationId]);

  if (loadError || !loaded) {
    return (
      <div className="mx-auto flex max-w-4xl flex-col">
        <PageHeader title="Edit Booking Details" />
        <p role="status" className="text-sm">
          {loadError ?? "Loading reservation…"}
        </p>
        {loadError && (
          <button
            type="button"
            onClick={() => navigate(backTo)}
            className={`${outlineButton} mt-4 self-start`}
          >
            Back to reservations
          </button>
        )}
      </div>
    );
  }

  const {reservation, slot, tables} = loaded;
  const started = new Date(slot.date_time_start).getTime() <= now;
  // the backend seats added guests only on free seats of the slot
  const freeInSlot = tables.reduce((sum, t) => sum + t.usable, 0);
  const minGuests = reservation.people;
  const maxGuests = Math.max(minGuests, freeInSlot);

  const assigned = [...allocation.values()].reduce((a, b) => a + b, 0);
  const isChosen = (id: string) => allocation.has(id);

  const chosenTables = (ids: Set<string>) =>
    tables.filter((t) => ids.has(t.table_id));

  const changeGuests = (n: number) => {
    setGuests(n);
    setAllocation((a) => fill(chosenTables(new Set(a.keys())), n));
  };

  const toggleTable = (id: string) =>
    setAllocation((a) => {
      const ids = new Set(a.keys());
      if (ids.has(id)) ids.delete(id);
      else ids.add(id);
      return fill(chosenTables(ids), guests);
    });

  const addRequirement = () => {
    const key = nextKey.current++;
    setRequirements((rs) => [...rs, {key, allergies: false, description: ""}]);
    setAddedKey(key);
  };

  const errorOf = (r: PartyRequirement) =>
    showErrors && !r.description.trim()
      ? "Describe the requirement or remove it."
      : undefined;

  const handleSave = async () => {
    if (requirements.some((r) => !r.description.trim())) {
      setShowErrors(true);
      toast.error("Describe every requirement or remove the empty ones.");
      return;
    }
    if (requirements.length > guests) {
      toast.error(
        `Add at most ${guests} requirements, one for each group of the party.`,
      );
      return;
    }
    if (assigned < guests) {
      toast.error(
        `Assigned table capacity (${assigned} seats) is not enough for ${guests} guests.`,
      );
      return;
    }

    const newRequirements = requirements.map(({allergies, description}) => ({
      allergies,
      description: description.trim(),
    }));
    const tablesTarget: TableAllocation[] = [...allocation]
      .filter(([, n]) => n > 0)
      .map(([table_id, seats_reserved]) => ({table_id, seats_reserved}));

    const peopleChanged = guests !== reservation.people;
    const requirementsChanged =
      requirementsKey(newRequirements) !== requirementsKey(reservation.requirements);
    if (
      !peopleChanged &&
      !requirementsChanged &&
      sameAllocation(allocation, allocationOf(reservation.tables))
    ) {
      toast.info("There are no changes to save.");
      return;
    }

    setSaving(true);
    const results: EmployeeChangeResult[] = [];
    try {
      // people first: the backend seats the new guests somewhere, then the
      // tables chosen here replace that seating, then the requirements
      // (there may be more of them now that the party is bigger)
      let current = reservation.tables;
      if (peopleChanged) {
        const r = await setReservationPeople(reservation.reservation_id, guests);
        results.push(r);
        current = r.tables;
      }
      if (!sameAllocation(allocation, allocationOf(current))) {
        results.push(
          await setReservationTables(reservation.reservation_id, tablesTarget),
        );
      }
      if (requirementsChanged) {
        results.push(
          await setReservationRequirements(
            reservation.reservation_id,
            newRequirements,
          ),
        );
      }

      toast.success(`Booking ${shortId(reservation.reservation_id)} has been updated.`);
      if (reservation.hiker && results.some((r) => r.changed && !r.confirmation_sent))
        toast.warning("The update email could not be sent to the hiker.");
      navigate(backTo);
    } catch (err) {
      toast.error((err as Error).message);
      // part of the changes may be saved already: show what the backend has now
      if (results.length > 0) {
        try {
          reset(await load(reservation.reservation_id));
          toast.info("Some changes were saved, the form shows the current booking.");
        } catch {
          // the form keeps the employee's changes
        }
      }
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <PageHeader
        title="Edit Booking Details"
        subtitle="Modify party size, table assignment, or dietary requirements for this reservation."
      />

      <p className="rounded-xl border border-gray-200 bg-white px-6 py-3 text-sm shadow-sm">
        Booking for: <span className="font-semibold">{contactOf(reservation).name}</span>
        {contactOf(reservation).details.map((d) => ` – ${d}`).join("")}
      </p>

      <Card
        title={`Booking ${shortId(reservation.reservation_id)}`}
        actions={
          <>
            <button
              type="button"
              onClick={() => navigate(backTo)}
              disabled={saving}
              className={outlineButton}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || started}
              title={started ? "This meal has already started" : undefined}
              className={primaryButton}
            >
              {saving ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        {started && (
          <p role="status" className="mb-4 text-sm text-[#cc6000]">
            This meal has already started, the booking can no longer be changed.
          </p>
        )}

        <div className="grid gap-6 lg:grid-cols-[2fr_3fr]">
          <section aria-labelledby="edit-general-title">
            <h3 id="edit-general-title" className="mb-2 text-sm font-semibold">
              General Details:
            </h3>
            <div className="flex flex-col gap-4 rounded-lg border border-gray-300 bg-gray-100 p-5 text-sm">
              {[
                ["Meal", mealOf(slot)],
                ["Date", formatDate(slot.date_time_start)],
                [
                  "Time Slot",
                  `${formatTime(slot.date_time_start)} - ${formatTime(slot.date_time_end)}`,
                ],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center gap-4">
                  <span className="w-20 shrink-0">{label}</span>
                  <input
                    value={value}
                    disabled
                    aria-label={label}
                    className={inputClass}
                  />
                </div>
              ))}

              <div className="flex items-center gap-4">
                <span id="edit-guests-label" className="w-20 shrink-0">
                  Guests
                </span>
                <button
                  type="button"
                  aria-label="Add a guest"
                  onClick={() => changeGuests(guests + 1)}
                  disabled={started || guests >= maxGuests}
                  title={guests >= maxGuests ? "No free seats left in this time slot" : undefined}
                  className={stepClass}
                >
                  +
                </button>
                <div
                  aria-labelledby="edit-guests-label"
                  aria-live="polite"
                  className={`${inputClass} w-16 text-center`}
                >
                  {guests}
                </div>
                <button
                  type="button"
                  aria-label="Remove a guest"
                  onClick={() => changeGuests(guests - 1)}
                  disabled={started || guests <= minGuests}
                  title={
                    guests <= minGuests
                      ? "The party can only grow: the hiker cancels to reduce it"
                      : undefined
                  }
                  className={stepClass}
                >
                  −
                </button>
              </div>
              <p className="text-xs text-gray-500">
                Meal, date and time slot can't be changed here.
              </p>
            </div>
          </section>

          <section aria-labelledby="edit-requirements-title">
            <h3 id="edit-requirements-title" className="mb-2 text-sm font-semibold">
              Dietary Restrictions and Allergies:
            </h3>
            <div className="flex flex-col gap-4 rounded-lg border border-gray-300 bg-gray-100 p-5">
              {requirements.length > 0 && (
                <ul className="flex flex-col gap-4">
                  {requirements.map((r, i) => (
                    <RequirementRow
                      key={r.key}
                      index={i + 1}
                      requirement={r}
                      autoFocus={r.key === addedKey}
                      error={errorOf(r)}
                      onChange={(changed) =>
                        setRequirements((rs) =>
                          rs.map((x) => (x.key === r.key ? {...x, ...changed} : x)),
                        )
                      }
                      onRemove={() =>
                        setRequirements((rs) => rs.filter((x) => x.key !== r.key))
                      }
                    />
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={addRequirement}
                disabled={started}
                className="cursor-pointer self-start text-sm font-semibold hover:underline disabled:cursor-not-allowed disabled:opacity-50"
              >
                + Add another requirement
              </button>
            </div>
          </section>
        </div>

        <section aria-labelledby="edit-tables-title" className="mt-6">
          <div className="mb-2 flex items-center justify-between gap-4">
            <h3 id="edit-tables-title" className="text-sm font-semibold">
              Table Assignment:
            </h3>
            <p
              aria-live="polite"
              className={`text-sm ${assigned < guests ? "font-semibold text-[#b00000]" : "text-gray-500"}`}
            >
              Assigned: {assigned} / {guests} Seats
            </p>
          </div>
          <ul className="grid gap-3 rounded-lg border border-gray-300 bg-gray-100 p-5 sm:grid-cols-2">
            {tables.map((t) => {
              const chosen = isChosen(t.table_id);
              const occupied = t.usable === 0;
              const seats = allocation.get(t.table_id) ?? 0;
              const note = occupied
                ? "Occupied"
                : chosen
                  ? `${seats} of ${t.usable} used`
                  : t.usable < t.seats
                    ? `${t.usable} free`
                    : "Available";
              return (
                <li key={t.table_id}>
                  <label
                    className={`flex items-center gap-3 rounded-md border px-3 py-2 text-sm ${
                      occupied
                        ? "cursor-not-allowed border-gray-300 text-gray-400"
                        : chosen
                          ? "cursor-pointer border-gray-500 bg-gray-300"
                          : "cursor-pointer border-gray-400 bg-white hover:bg-gray-50"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={chosen}
                      disabled={occupied || started}
                      onChange={() => toggleTable(t.table_id)}
                      className="h-4 w-4 accent-[#24414f]"
                    />
                    <span>
                      {t.number} – {t.seats} Seats{" "}
                      <span className="text-gray-500">({note})</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      </Card>
    </div>
  );
}
