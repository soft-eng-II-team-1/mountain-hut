import {useEffect, useState} from "react";
import {useNavigate} from "react-router";
import {getBookableSlots} from "../../../api/reservations";
import {useAuthStore} from "../../../store";
import {
  dayRange,
  formatTime,
  mealOf,
  toInputDate,
} from "../../../lib/slotTime";
import {STAFF_ROLES, type BookableSlot} from "../../../types";
import type {BookTableState} from "../../booking/pages/BookTablePage";
import MenuView from "../components/MenuView";
import {hasMenu} from "../lib/menu";

type LoadedSlots = {date: string; slots: BookableSlot[]; error?: string};

// Public page: the meal times of a day and their menus, so a party can pick what suits them
export default function MealsAndMenusPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [date, setDate] = useState(() => toInputDate(new Date()));
  const [loaded, setLoaded] = useState<LoadedSlots | null>(null);

  // the slots that can still be booked (the backend hides those starting in less than 2 hours)
  useEffect(() => {
    if (!date) return;
    let cancelled = false;
    const {from, to} = dayRange(date);
    getBookableSlots(from, to, 1)
      .then((slots) => !cancelled && setLoaded({date, slots}))
      .catch(
        (err: Error) =>
          !cancelled && setLoaded({date, slots: [], error: err.message}),
      );
    return () => {
      cancelled = true;
    };
  }, [date]);

  const loading = loaded?.date !== date;
  const slots = loading ? [] : loaded.slots;

  // staff cannot book from the website
  const canBook = !user || !STAFF_ROLES.includes(user.role);

  // the party size is picked on the booking page, starting from this slot
  const handleBook = (slot: BookableSlot) => {
    const state: BookTableState = {date, guests: 2, slotId: slot.slot_id};
    if (user) navigate("/book", {state});
    else navigate("/login", {state: {from: "/book", fromState: state}});
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-12 text-[#23404d]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Meals and Menus</h1>
          <p className="text-sm">
            View daily meal times and menus to find options that suit your
            party.
          </p>
        </div>
        <label className="flex flex-col gap-1 text-sm">
          Date
          <input
            type="date"
            value={date}
            min={toInputDate(new Date())}
            onChange={(e) => setDate(e.target.value)}
            className="h-11 rounded-md border border-gray-400 bg-[#f1f1f1] px-3 text-sm outline-none focus:border-[#24414f]"
          />
        </label>
      </div>

      {loading ? (
        <p role="status" className="mt-10 text-sm">
          Loading…
        </p>
      ) : loaded.error ? (
        <p role="alert" className="mt-10 text-sm text-[#8a0404]">
          {loaded.error}
        </p>
      ) : slots.length === 0 ? (
        <p role="status" className="mt-10 text-sm text-[#cc6000]">
          No meals can be booked on this day. Bookings close 2 hours before the
          meal: try another date.
        </p>
      ) : (
        <div className="mt-8 grid gap-8 md:grid-cols-2">
          {slots.map((slot) => (
            <section
              key={slot.slot_id}
              aria-labelledby={`meal-${slot.slot_id}`}
              className="flex flex-col rounded-2xl bg-white p-6 shadow-[0_8px_20px_rgba(0,0,0,0.25)] md:p-8"
            >
              <div className="border-b border-gray-300 pb-3">
                <h2 id={`meal-${slot.slot_id}`} className="text-2xl">
                  {mealOf(slot)}
                </h2>
                <p className="text-lg">
                  {formatTime(slot.date_time_start)} -{" "}
                  {formatTime(slot.date_time_end)}
                </p>
              </div>

              <div className="mt-4 flex-1">
                {hasMenu(slot) ? (
                  <MenuView blocks={slot.menu_blocks ?? []} />
                ) : (
                  <p className="text-sm italic text-gray-500">
                    The menu for this meal has not been published yet.
                  </p>
                )}
              </div>

              {canBook && (
                <button
                  type="button"
                  onClick={() => handleBook(slot)}
                  className="mt-6 cursor-pointer self-end rounded-lg bg-[#cc6000] px-5 py-1.5 text-sm font-semibold text-white shadow-md transition hover:bg-[#b35400]"
                >
                  Book Now
                </button>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
