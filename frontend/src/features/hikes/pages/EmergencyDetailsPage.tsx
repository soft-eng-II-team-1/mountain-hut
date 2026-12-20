import {useEffect, useState, type ReactNode} from "react";
import {Link, useParams} from "react-router";
import {getOverdueHikes} from "../../../api/hikes";
import type {OverdueHike} from "../../../types";
import WarningIcon from "../components/WarningIcon";
import {dateTime, partySizeText, personText} from "../lib/hikeDetails";

// the hike, null when it is no longer overdue (returned, or not found)
type Loaded = {hike: OverdueHike | null} | {error: string};

// MH-25: the warden sees route, party and emergency information of an overdue hike
export default function EmergencyDetailsPage() {
  const {hikeId} = useParams();
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    let active = true;
    getOverdueHikes()
      .then(
        (hikes) =>
          active &&
          setLoaded({hike: hikes.find((h) => h.hike_id === hikeId) ?? null}),
      )
      .catch((err: Error) => active && setLoaded({error: err.message}));
    return () => {
      active = false;
    };
  }, [hikeId]);

  const hike = loaded && "hike" in loaded ? loaded.hike : null;

  return (
    <div className="mx-auto max-w-4xl">
      <Link to="/admin/hikes" className="text-sm hover:underline">
        ← Back to Active Hikes
      </Link>
      <div className="mt-2 mb-4">
        <h1 className="text-2xl font-semibold">
          Emergency Details
          {hike && ` – ${hike.hiker.name} ${hike.hiker.surname}`}
        </h1>
        <p className="text-sm">
          Route, party, and emergency information for overdue hike.
        </p>
      </div>

      {!loaded ? (
        <p className="py-6 text-center text-sm">Loading…</p>
      ) : "error" in loaded ? (
        <p className="py-6 text-center text-sm">
          We couldn’t load the emergency details: {loaded.error}
        </p>
      ) : !hike ? (
        <p className="py-6 text-center text-sm">
          This hike is no longer overdue: the hiker may have confirmed their
          safe arrival.
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <p
            role="alert"
            className="flex items-center gap-3 rounded-md bg-[#8b0d0d] px-4 py-2.5 text-sm font-medium text-white"
          >
            <WarningIcon className="h-5 w-5 shrink-0" />
            Overdue – Expected Return: {dateTime(hike.date_time_end)}
          </p>

          <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
            <Card title="Emergency and Contact Information">
              <Item label="Lead Hiker">
                {hike.hiker.name} {hike.hiker.surname} ({hike.hiker.email})
              </Item>
              <Item label="Phone Number">{hike.hiker.phone || "Not provided"}</Item>
              <div className="rounded-md border border-gray-400 bg-[#e4e4e4] px-3 py-2">
                <p className="font-semibold">Emergency Contact:</p>
                <p className="break-words">
                  {hike.hiker.emergency_contact || "Not provided"}
                </p>
              </div>
              <Item label="Notes">{hike.hiker.notes || "None"}</Item>
            </Card>

            <Card title="Route Information">
              <Item label="Route Description">{hike.route}</Item>
              <Item label="Destination">{hike.destination}</Item>
              <Item label="Departure">{dateTime(hike.date_time_start)}</Item>
              <Item label="Expected Return">{dateTime(hike.date_time_end)}</Item>
              <Item label="Waypoints">
                {hike.waypoints.length > 0 ? hike.waypoints.join(", ") : "–"}
              </Item>
            </Card>
          </div>

          <Card title="Party Information">
            <Item label="Total Party Size">
              {partySizeText(hike, true)}
            </Item>
            <Item label="Known Companions">
              {hike.people.length === 0 ? (
                "None"
              ) : (
                <ul className="list-inside list-disc">
                  {hike.people.map((p, i) => (
                    <li key={i}>{personText(p)}</li>
                  ))}
                </ul>
              )}
            </Item>
          </Card>
        </div>
      )}
    </div>
  );
}

function Card({title, children}: {title: string; children: ReactNode}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-gray-300 bg-white p-5 text-sm shadow-sm">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Item({label, children}: {label: string; children: ReactNode}) {
  return (
    <div>
      <p className="text-[#23404d]/80">{label}:</p>
      <div className="break-words">{children}</div>
    </div>
  );
}
