import {useEffect, useState} from "react";
import PageHeader from "../components/PageHeader";
import {getSlotsOccupancy} from "../../../api/slots";
import {dayRange, formatTime, mealOf, toInputDate} from "../../../lib/slotTime";
import type {SlotOccupancy} from "../../../types";

// reloaded this often, so new bookings show up without refreshing the page
const REFRESH_MS = 60 * 1000;

type Loaded = {date: string; slots: SlotOccupancy[]} | {date: string; error: string};

const percentOf = (booked: number, total: number) =>
  total > 0 ? Math.round((booked / total) * 100) : 0;

// bar and text colour by how full the slot is
const levelOf = (slot: SlotOccupancy) => {
  const percent = percentOf(slot.booked_seats, slot.total_seats);
  if (slot.total_seats > 0 && slot.remaining_seats <= 0)
    return {bar: "bg-[#8b0d0d]", text: "text-[#8b0d0d]"};
  if (percent >= 75) return {bar: "bg-[#cc6000]", text: "text-[#cc6000]"};
  if (percent >= 40) return {bar: "bg-[#f5a54a]", text: "text-[#e08a1e]"};
  return {bar: "bg-[#2e6b3a]", text: "text-[#2e6b3a]"};
};

// MH-12: employees see the booked and remaining seats of every slot of a day
export default function OccupancyPage() {
  const [date, setDate] = useState(() => toInputDate(new Date()));
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!date) return;
    let active = true;
    const {from, to} = dayRange(date);
    const load = () =>
      getSlotsOccupancy(from, to)
        .then((slots) => active && setLoaded({date, slots}))
        .catch((err: Error) => active && setLoaded({date, error: err.message}));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [date]);

  // what is shown belongs to the chosen day, otherwise it is still loading
  const current = loaded && loaded.date === date ? loaded : null;
  const slots = current && "slots" in current ? current.slots : [];
  const totalSeats = slots.reduce((sum, s) => sum + s.total_seats, 0);
  const bookedSeats = slots.reduce((sum, s) => sum + s.booked_seats, 0);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Occupancy Monitoring"
        subtitle="View the booked and remaining capacity of every time slot to monitor demand and prepare accordingly."
      />

      <div className="mb-4 flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-2">
          <span className="font-medium">Date</span>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-44 rounded-sm border border-gray-400 bg-white px-3 py-1.5 text-sm focus:border-[#24414f] focus:outline-none"
          />
        </label>
        {slots.length > 0 && (
          <div className="flex flex-wrap gap-x-10 gap-y-1 rounded-sm bg-white px-4 py-2 text-sm">
            <p>
              <span className="font-medium">Total Booked:</span> {bookedSeats}/
              {totalSeats} Seats
            </p>
            <p>
              <span className="font-medium">Overall Occupancy:</span>{" "}
              {percentOf(bookedSeats, totalSeats)}%
            </p>
          </div>
        )}
      </div>

      <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm md:p-6">
        {!date ? (
          <p className="py-6 text-center text-sm">Choose a date.</p>
        ) : !current ? (
          <p className="py-6 text-center text-sm">Loading…</p>
        ) : "error" in current ? (
          <p className="py-6 text-center text-sm">
            We couldn’t load the occupancy: {current.error}
          </p>
        ) : slots.length === 0 ? (
          <p className="py-6 text-center text-sm">
            There are no time slots on this day.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {slots.map((s) => (
              <OccupancyRow key={s.slot_id} slot={s} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function OccupancyRow({slot: s}: {slot: SlotOccupancy}) {
  const percent = percentOf(s.booked_seats, s.total_seats);
  const level = levelOf(s);
  const full = s.total_seats > 0 && s.remaining_seats <= 0;

  return (
    <li className="grid grid-cols-2 items-center gap-x-6 gap-y-3 rounded-xl border border-gray-500 px-4 py-3 text-sm sm:grid-cols-[7rem_9rem_1fr]">
      <div>
        <p className="font-medium">{mealOf(s)}</p>
        <p>
          {formatTime(s.date_time_start)} – {formatTime(s.date_time_end)}
        </p>
      </div>
      <div>
        <p>
          <span className="font-medium">Booked:</span> {s.booked_seats} Seats
        </p>
        <p>
          <span className="font-medium">Remaining:</span>{" "}
          {Math.max(s.remaining_seats, 0)} Seats
        </p>
      </div>
      <div className="col-span-2 sm:col-span-1">
        <p>
          <span className="font-medium">Total:</span> {s.total_seats} Seats
        </p>
        {s.total_seats === 0 ? (
          <p className="text-[#23404d]/70">No tables assigned</p>
        ) : (
          <div className="flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${mealOf(s)} occupancy`}
              className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200"
            >
              <div
                className={`h-full rounded-full ${level.bar}`}
                style={{width: `${Math.min(percent, 100)}%`}}
              />
            </div>
            <span className="w-28 shrink-0 text-right">
              {full ? (
                <span className={`font-semibold ${level.text}`}>Full</span>
              ) : (
                <>
                  <span className={`font-semibold ${level.text}`}>{percent}%</span>{" "}
                  Occupied
                </>
              )}
            </span>
          </div>
        )}
      </div>
    </li>
  );
}
