import {useEffect, useState, type ReactNode} from "react";
import PageHeader from "../../admin/components/PageHeader";
import {getActiveHikes} from "../../../api/hikes";
import {formatDate, formatTime} from "../../../lib/slotTime";
import type {ActiveHike} from "../../../types";

// the list is reloaded this often, so new hikes show up and late ones turn overdue
const REFRESH_MS = 60 * 1000;

type Loaded = {hikes: ActiveHike[]; at: number} | {error: string};

// "3 Dec 2026, 07:30"
const dateTime = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;

// MH-21: employees monitor the hikers currently out and when they should be back
export default function ActiveHikesPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      getActiveHikes()
        .then((hikes) => active && setLoaded({hikes, at: Date.now()}))
        .catch((err: Error) => active && setLoaded({error: err.message}));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Active Hikes"
        subtitle="Monitor hikers currently on a hike and check their expected return times."
      />

      <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm md:p-6">
        {!loaded ? (
          <p className="py-6 text-center text-sm">Loading…</p>
        ) : "error" in loaded ? (
          <p className="py-6 text-center text-sm">
            We couldn’t load the active hikes: {loaded.error}
          </p>
        ) : loaded.hikes.length === 0 ? (
          <p className="py-6 text-center text-sm">
            No hikers are currently on a hike.
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {loaded.hikes.map((h) => (
              <HikeCard
                key={h.hike_id}
                hike={h}
                overdue={new Date(h.date_time_end).getTime() < loaded.at}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function HikeCard({hike: h, overdue}: {hike: ActiveHike; overdue: boolean}) {
  return (
    <li
      className={`rounded-xl border px-4 py-3 text-sm ${
        overdue ? "border-[#c62828]" : "border-gray-500"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          {h.hiker.name} {h.hiker.surname} ({h.hiker.email})
        </p>
        <span
          className={`font-semibold ${overdue ? "text-[#c62828]" : "text-[#2e6b3a]"}`}
        >
          {overdue ? "Overdue" : "Active"}
        </span>
      </div>

      <p className="mt-3 font-semibold break-words">{h.route}</p>
      <div className="mt-1 grid gap-x-8 gap-y-1 sm:grid-cols-2">
        <Field label="Destination">{h.destination}</Field>
        <Field label="Departure">{dateTime(h.date_time_start)}</Field>
        <Field label="Waypoints">
          {h.waypoints.length > 0 ? h.waypoints.join(", ") : "–"}
        </Field>
        <Field label="Expected Return">{dateTime(h.date_time_end)}</Field>
      </div>

      {/* whom to call when a hiker is late */}
      {overdue && (h.hiker.phone || h.hiker.emergency_contact) && (
        <div className="mt-3 grid gap-x-8 gap-y-1 border-t border-gray-200 pt-2 sm:grid-cols-2">
          {h.hiker.phone && <Field label="Phone">{h.hiker.phone}</Field>}
          {h.hiker.emergency_contact && (
            <Field label="Emergency Contact">{h.hiker.emergency_contact}</Field>
          )}
        </div>
      )}
    </li>
  );
}

function Field({label, children}: {label: string; children: ReactNode}) {
  return (
    <p className="flex justify-between gap-4">
      <span className="shrink-0 font-semibold">{label}:</span>
      <span className="text-right break-words">{children}</span>
    </p>
  );
}
