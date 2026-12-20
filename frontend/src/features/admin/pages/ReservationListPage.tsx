import {useEffect, useState} from "react";
import {Link, useSearchParams} from "react-router";
import {getSlots} from "../../../api/slots";
import {getSlotReservations} from "../../../api/reservations";
import {dayRange, slotLabel, toInputDate} from "../../../lib/slotTime";
import type {Slot, StaffReservation} from "../../../types";
import WarningIcon from "../../hikes/components/WarningIcon";
import PageHeader from "../components/PageHeader";
import {inputClass, primaryButton} from "../components/reservations/ui";
import {contactOf, shortId, tablesLabel} from "../lib/reservations";

// how many requirements a card shows before "+N more"
const SHOWN_REQUIREMENTS = 2;

type Loaded<T> = {key: string; data: T; error?: string};

// MH-13: the reservations of a time slot, to find the one to change.
// Date and slot live in the address, so going back from the edit page keeps them
export default function ReservationListPage() {
  const [params, setParams] = useSearchParams();
  const date = params.get("date") || toInputDate(new Date());
  const [search, setSearch] = useState("");
  // when the page opened, to tell which slots have started
  const [now] = useState(() => Date.now());

  const [slots, setSlots] = useState<Loaded<Slot[]> | null>(null);
  const [reservations, setReservations] =
    useState<Loaded<StaffReservation[]> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const {from, to} = dayRange(date);
    getSlots(from, to)
      .then((data) => !cancelled && setSlots({key: date, data}))
      .catch(
        (err: Error) =>
          !cancelled && setSlots({key: date, data: [], error: err.message}),
      );
    return () => {
      cancelled = true;
    };
  }, [date]);

  const daySlots = slots?.key === date ? slots.data : [];
  // the chosen slot, else the next one still to come, else the last of the day
  const slot =
    daySlots.find((s) => s.slot_id === params.get("slot")) ??
    daySlots.find((s) => new Date(s.date_time_end).getTime() > now) ??
    daySlots.at(-1);
  const slotId = slot?.slot_id;

  useEffect(() => {
    if (!slotId) return;
    let cancelled = false;
    getSlotReservations(slotId)
      .then((data) => !cancelled && setReservations({key: slotId, data}))
      .catch(
        (err: Error) =>
          !cancelled &&
          setReservations({key: slotId, data: [], error: err.message}),
      );
    return () => {
      cancelled = true;
    };
  }, [slotId]);

  const choose = (next: {date?: string; slot?: string}) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        if (next.date !== undefined) {
          out.set("date", next.date);
          out.delete("slot");
        }
        if (next.slot !== undefined) out.set("slot", next.slot);
        return out;
      },
      {replace: true},
    );

  const query = search.trim().toLowerCase();
  const loadingSlots = slots?.key !== date;
  const loadingReservations = !!slotId && reservations?.key !== slotId;
  const list =
    slotId && reservations?.key === slotId
      ? reservations.data.filter(
          (r) => !query || contactOf(r).searchable.includes(query),
        )
      : [];
  const started = slot ? new Date(slot.date_time_start).getTime() <= now : false;

  let message: string | null = null;
  if (loadingSlots) message = "Loading time slots…";
  else if (slots.error) message = slots.error;
  else if (!slot) message = "There are no time slots on this day.";
  // the backend lists only reservations of meals still to come
  else if (started)
    message = "This meal has already started, its reservations can no longer be changed.";
  else if (loadingReservations) message = "Loading reservations…";
  else if (reservations?.error) message = reservations.error;
  else if (list.length === 0)
    message = query
      ? "No reservation matches your search."
      : "No reservations for this time slot.";

  return (
    <div className="mx-auto flex max-w-4xl flex-col">
      <PageHeader
        title="Reservations"
        subtitle="Search by hiker or filter by time slot to view, edit, or create reservations"
        action={
          <Link to="/admin/reservations/new" className={primaryButton}>
            + New Reservation
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, phone number or email..."
          aria-label="Search reservations"
          className={`${inputClass} min-w-56 flex-[2]`}
        />
        <input
          type="date"
          value={date}
          onChange={(e) => e.target.value && choose({date: e.target.value})}
          aria-label="Date"
          className={`${inputClass} w-auto flex-1`}
        />
        <select
          value={slotId ?? ""}
          onChange={(e) => choose({slot: e.target.value})}
          disabled={daySlots.length === 0}
          aria-label="Time slot"
          className={`${inputClass} w-auto flex-1 cursor-pointer`}
        >
          {daySlots.length === 0 ? (
            <option value="">—</option>
          ) : (
            daySlots.map((s) => (
              <option key={s.slot_id} value={s.slot_id}>
                {slotLabel(s)}
              </option>
            ))
          )}
        </select>
      </div>

      <section className="min-h-64 rounded-xl border border-gray-200 bg-white p-4 shadow-sm md:p-5">
        {message ? (
          <p role="status" className="py-10 text-center text-sm text-gray-500">
            {message}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {list.map((r) => (
              <ReservationRow
                key={r.reservation_id}
                reservation={r}
                editable={!started}
                backTo={`?${params}`}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ReservationRow({
  reservation: r,
  editable,
  backTo,
}: {
  reservation: StaffReservation;
  editable: boolean;
  backTo: string;
}) {
  const {name, detail} = contactOf(r);
  // allergies first: the kitchen must see them
  const requirements = [...r.requirements].sort(
    (a, b) => Number(b.allergies) - Number(a.allergies),
  );
  const hidden = requirements.length - SHOWN_REQUIREMENTS;

  return (
    <li className="grid items-center gap-x-6 gap-y-2 rounded-xl border border-gray-400 px-5 py-3 text-sm sm:grid-cols-[auto_1.7fr_1.1fr_1.5fr_auto]">
      <span className="font-semibold">{shortId(r.reservation_id)}</span>
      <div className="min-w-0">
        <p className="truncate font-semibold">{name}</p>
        <p className="truncate text-gray-500">{detail}</p>
      </div>
      <div>
        <p className="font-semibold">
          {r.people} {r.people === 1 ? "Guest" : "Guests"}
        </p>
        <p>Tables: {tablesLabel(r.tables) || "—"}</p>
      </div>
      {requirements.length === 0 ? (
        <p className="text-gray-500">No dietary restrictions.</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-1">
          {requirements.slice(0, SHOWN_REQUIREMENTS).map((q, i) => (
            <li key={i} className="flex items-center gap-2">
              {q.allergies ? (
                <WarningIcon className="h-4 w-4 shrink-0 text-[#b00000]" />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#536b75] text-[10px] font-bold text-white"
                >
                  i
                </span>
              )}
              <span className="truncate">
                {q.allergies && <span className="sr-only">Allergy: </span>}
                {q.description}
              </span>
            </li>
          ))}
          {hidden > 0 && <li className="pl-6 text-gray-500">+{hidden} more</li>}
        </ul>
      )}
      {editable ? (
        <Link
          to={`/admin/reservations/${r.reservation_id}/edit`}
          state={{backTo}}
          className={`${primaryButton} justify-self-start sm:justify-self-end`}
        >
          Manage
        </Link>
      ) : (
        <span
          title="This meal has already started"
          className={`${primaryButton} cursor-not-allowed justify-self-start opacity-50 sm:justify-self-end`}
        >
          Manage
        </span>
      )}
    </li>
  );
}
