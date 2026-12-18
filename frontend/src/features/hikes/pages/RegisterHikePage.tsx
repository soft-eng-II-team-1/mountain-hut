import {useEffect, useState, type FormEvent} from "react";
import {useNavigate} from "react-router";
import {getPopularHikes, registerHike} from "../../../api/hikes";
import {toast} from "../../../components/popup";
import {toInputDate} from "../../../lib/slotTime";
import type {PopularHike} from "../../../types";
import PartyFields, {fieldClass, labelClass} from "../components/PartyFields";
import {emptyParty, validateParty, type PartyForm} from "../lib/party";

type Form = {
  destination: string;
  // comma separated in the field, sent as a list
  waypoints: string;
  route: string;
  departureDate: string;
  departureTime: string;
  returnDate: string;
  returnTime: string;
};

type LoadedRoutes = {routes: PopularHike[]} | {error: string};

const today = toInputDate(new Date());

const emptyForm: Form = {
  destination: "",
  waypoints: "",
  route: "",
  departureDate: today,
  departureTime: "07:30",
  returnDate: today,
  returnTime: "17:30",
};

// "Viso Mozzo, Lago Fiorenza" -> ["Viso Mozzo", "Lago Fiorenza"]
const toWaypoints = (text: string) =>
  text
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

// "YYYY-MM-DD" + "HH:MM" in local time
const toDate = (date: string, time: string) => new Date(`${date}T${time}`);

export default function RegisterHikePage() {
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>(emptyForm);
  const [routes, setRoutes] = useState<LoadedRoutes | null>(null);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [party, setParty] = useState<PartyForm>(emptyParty);
  const [saving, setSaving] = useState(false);

  const set = (key: keyof Form) => (value: string) => {
    setForm((f) => ({...f, [key]: value}));
    // editing the route by hand means it is no longer the predefined one
    if (key === "destination" || key === "waypoints" || key === "route")
      setRouteId(null);
  };

  useEffect(() => {
    let active = true;
    getPopularHikes()
      .then((list) => active && setRoutes({routes: list}))
      .catch((err: Error) => active && setRoutes({error: err.message}));
    return () => {
      active = false;
    };
  }, []);

  const pickRoute = (route: PopularHike) => {
    setRouteId(route.popular_hike_id);
    setForm((f) => ({
      ...f,
      destination: route.destination,
      waypoints: route.waypoints.join(", "),
      route: route.route,
    }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const departure = toDate(form.departureDate, form.departureTime);
    const expectedReturn = toDate(form.returnDate, form.returnTime);

    if (!form.destination.trim()) {
      toast.error("Please enter a destination.");
      return;
    }
    if (!form.route.trim()) {
      toast.error("Please describe your route.");
      return;
    }
    if (Number.isNaN(departure.getTime()) || Number.isNaN(expectedReturn.getTime())) {
      toast.error("Please enter the departure and return date and time.");
      return;
    }
    if (expectedReturn <= departure) {
      toast.error("The expected return must be after the planned departure.");
      return;
    }
    if (departure <= new Date()) {
      toast.error("The planned departure must be in the future.");
      return;
    }
    const partyResult = validateParty(party);
    if ("error" in partyResult) {
      toast.error(partyResult.error);
      return;
    }

    setSaving(true);
    try {
      await registerHike({
        destination: form.destination.trim(),
        route: form.route.trim(),
        waypoints: toWaypoints(form.waypoints),
        date_time_start: departure.toISOString(),
        date_time_end: expectedReturn.toISOString(),
        ...partyResult.data,
      });
      toast.success("Hike successfully registered.");
      navigate("/profile/hikes");
    } catch (err) {
      toast.error((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-6 py-12 text-[#23404d]">
      <h1 className="text-2xl font-semibold">Register a Hike</h1>
      <p className="text-sm">
        Log your planned hike before departure so the hut has key details if
        you do not return as expected.
      </p>

      <form
        onSubmit={handleSubmit}
        className="mt-6 flex flex-col gap-4 rounded-2xl bg-white p-8 shadow-[0_4px_12px_rgba(0,0,0,0.15)]"
      >
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Popular/Predefined Routes</h2>
          {!routes ? (
            <p className="text-sm text-[#23404d]/70">Loading routes…</p>
          ) : "error" in routes ? (
            <p className="text-sm text-[#23404d]/70">
              We couldn’t load the popular routes: {routes.error}
            </p>
          ) : routes.routes.length === 0 ? (
            <p className="text-sm text-[#23404d]/70">
              No predefined routes yet. Fill in your route below.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {routes.routes.map((route) => {
                const active = route.popular_hike_id === routeId;
                return (
                  <button
                    key={route.popular_hike_id}
                    type="button"
                    aria-pressed={active}
                    title={route.route}
                    onClick={() => pickRoute(route)}
                    className={`cursor-pointer rounded-full px-4 py-1.5 text-sm transition ${
                      active
                        ? "bg-[#24414f] text-white"
                        : "bg-[#c9ced1] text-[#23404d] hover:bg-[#b8bec2]"
                    }`}
                  >
                    {route.destination}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid gap-4 md:grid-cols-[3fr_2fr]">
          <div className="flex flex-col gap-4">
            <label className={labelClass}>
              Destination
              <input
                type="text"
                required
                value={form.destination}
                onChange={(e) => set("destination")(e.target.value)}
                placeholder="e.g. Rifugio Quintino Sella"
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Intermediate Waypoints
              <input
                type="text"
                value={form.waypoints}
                onChange={(e) => set("waypoints")(e.target.value)}
                placeholder="e.g. Viso Mozzo, Lago Fiorenza"
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Route Description
              <input
                type="text"
                required
                value={form.route}
                onChange={(e) => set("route")(e.target.value)}
                placeholder="e.g. Via the Chiaretto lake"
                className={fieldClass}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 content-start gap-4">
            <label className={labelClass}>
              Planned Departure Date
              <input
                type="date"
                required
                min={today}
                value={form.departureDate}
                onChange={(e) => set("departureDate")(e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Planned Departure Time
              <input
                type="time"
                required
                value={form.departureTime}
                onChange={(e) => set("departureTime")(e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Expected Return Date
              <input
                type="date"
                required
                min={form.departureDate || today}
                value={form.returnDate}
                onChange={(e) => set("returnDate")(e.target.value)}
                className={fieldClass}
              />
            </label>
            <label className={labelClass}>
              Expected Return Time
              <input
                type="time"
                required
                value={form.returnTime}
                onChange={(e) => set("returnTime")(e.target.value)}
                className={fieldClass}
              />
            </label>
          </div>
        </div>

        <hr className="mx-auto my-2 w-4/5 border-gray-300" />

        <PartyFields party={party} onChange={setParty} disabled={saving} />

        <div className="mt-2 flex justify-end gap-3">
          <button
            type="button"
            onClick={() => navigate("/profile/hikes")}
            disabled={saving}
            className="cursor-pointer rounded-lg border border-[#24414f] bg-white px-5 py-2 text-sm font-semibold text-[#24414f] transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="cursor-pointer rounded-lg bg-[#cc6000] px-5 py-2 text-sm font-semibold text-white shadow-md transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Registering…" : "Register Hike"}
          </button>
        </div>
      </form>
    </div>
  );
}
