import {useEffect, useState, type ReactNode} from "react";
import {Link} from "react-router";
import PageHeader from "../../admin/components/PageHeader";
import {getActiveHikes, getOverdueHikes} from "../../../api/hikes";
import {useAuthStore} from "../../../store";
import type {ActiveHike} from "../../../types";
import WarningIcon from "../components/WarningIcon";
import {
  dateTime,
  isMissing,
  isOverdue,
  partySizeText,
  personText,
} from "../lib/hikeDetails";

// the list is reloaded this often, so new hikes show up and late ones turn overdue
const REFRESH_MS = 60 * 1000;

type Loaded = {hikes: ActiveHike[]; at: number} | {error: string};

// MH-21: staff monitor the hikers currently out and when they should be back.
// MH-25: the warden opens the emergency details of an overdue hike.
// Employees get every active hike; the backend only gives wardens the overdue ones
export default function ActiveHikesPage() {
  const isWarden = useAuthStore((s) => s.user?.role === "warden");
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      (isWarden ? getOverdueHikes() : getActiveHikes())
        .then((hikes) => active && setLoaded({hikes, at: Date.now()}))
        .catch((err: Error) => active && setLoaded({error: err.message}));
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [isWarden]);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={isWarden ? "Overdue Hikes" : "Active Hikes"}
        subtitle={
          isWarden
            ? "Monitor hikers who have not returned by their expected time and access their emergency details."
            : "Monitor hikers currently on a hike and check their expected return times."
        }
      />

      <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm md:p-6">
        {!loaded ? (
          <p className="py-6 text-center text-sm">Loading…</p>
        ) : "error" in loaded ? (
          <p className="py-6 text-center text-sm">
            We couldn’t load the hikes: {loaded.error}
          </p>
        ) : loaded.hikes.length === 0 ? (
          <p className="py-6 text-center text-sm">
            {isWarden
              ? "No hikers are overdue."
              : "No hikers are currently on a hike."}
          </p>
        ) : (
          <ul className="flex flex-col gap-3">
            {loaded.hikes.map((h) => (
              <HikeCard
                key={h.hike_id}
                hike={h}
                overdue={isOverdue(h, loaded.at)}
                missing={isMissing(h, loaded.at)}
                isWarden={isWarden}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function HikeCard({
  hike: h,
  overdue,
  missing,
  isWarden,
}: {
  hike: ActiveHike;
  overdue: boolean;
  // MH-24: 2 hours late, when the alerts start
  missing: boolean;
  isWarden: boolean;
}) {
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
        {missing ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#c62828] px-2.5 py-0.5 text-xs font-semibold text-white">
            <WarningIcon className="h-3.5 w-3.5" />
            Missing
          </span>
        ) : (
          <span
            className={`font-semibold ${overdue ? "text-[#c62828]" : "text-[#2e6b3a]"}`}
          >
            {overdue ? "Overdue" : "Active"}
          </span>
        )}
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

      <hr className="mx-auto my-3 w-4/5 border-gray-300" />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-semibold">Party Details:</p>
          <p>Party Size: {partySizeText(h)}</p>
          {h.people.length > 0 && (
            <ul className="mt-1 list-inside list-disc">
              {h.people.map((p, i) => (
                <li key={i}>{personText(p)}</li>
              ))}
            </ul>
          )}
        </div>

        {/* only the warden accesses the emergency details (MH-25) */}
        {isWarden && overdue && (
          <Link
            to={`/admin/hikes/${h.hike_id}/emergency`}
            className="inline-flex items-center gap-2 rounded-lg bg-[#8b0d0d] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#6f0a0a]"
          >
            <WarningIcon />
            Emergency Details
          </Link>
        )}
      </div>

      {/* whom to call when a hiker is late */}
      {!isWarden && overdue && (h.hiker.phone || h.hiker.emergency_contact) && (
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
