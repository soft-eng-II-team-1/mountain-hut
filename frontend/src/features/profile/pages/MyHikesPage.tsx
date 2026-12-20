import {useEffect, useState} from "react";
import {Link} from "react-router";
import {confirmSafeArrival, getCurrentHike} from "../../../api/hikes";
import {toast} from "../../../components/popup";
import {formatDate, formatTime} from "../../../lib/slotTime";
import type {Hike} from "../../../types";
import {PageTitle, Panel, outlineButton, primaryButton} from "../components/BookingUi";

// the backend gives the hiker's current hike only (null if none)
type Loaded = {hike: Hike | null} | {error: string};

export default function MyHikesPage() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [confirming, setConfirming] = useState<Hike | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getCurrentHike()
      .then((hike) => active && setLoaded({hike}))
      .catch((err: Error) => active && setLoaded({error: err.message}));
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const upcoming = loaded && "hike" in loaded && loaded.hike ? [loaded.hike] : [];

  const handleConfirm = async () => {
    if (!confirming) return;
    setBusy(true);
    try {
      const done = await confirmSafeArrival(confirming.hike_id);
      toast.success(
        done.cancelled
          ? "Your planned hike has been cancelled."
          : "Hike marked as safely completed.",
      );
      setReloadKey((k) => k + 1);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl">
      <PageTitle title="My Hikes">
        Register and view your planned hikes before departure.
      </PageTitle>

      <Panel>
        <h3 className="mb-4 text-xl font-semibold">Planned Hikes</h3>

        {!loaded ? (
          <p className="py-6 text-center">Loading...</p>
        ) : "error" in loaded ? (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <p>We couldn’t load your hikes: {loaded.error}</p>
            <button
              type="button"
              onClick={() => {
                setLoaded(null);
                setReloadKey((k) => k + 1);
              }}
              className={primaryButton}
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <div>
              <h4 className="mb-2 text-sm font-semibold">
                Upcoming ({upcoming.length})
              </h4>
              {upcoming.length === 0 ? (
                <p className="py-4 text-center text-sm">
                  No upcoming hikes planned.
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {upcoming.map((h) => (
                    <HikeRow
                      key={h.hike_id}
                      hike={h}
                      onConfirm={() => setConfirming(h)}
                    />
                  ))}
                </ul>
              )}
            </div>
            <hr className="mx-auto w-4/5 border-gray-300" />
            <p className="text-center text-sm">
              Planning your next adventure?{" "}
              <Link to="/hikes" className="underline">
                Register a hike.
              </Link>
            </p>
          </div>
        )}
      </Panel>

      {confirming && (
        <ConfirmArrival
          busy={busy}
          onConfirm={handleConfirm}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

function HikeRow({hike: h, onConfirm}: {hike: Hike; onConfirm: () => void}) {
  const sameDay =
    formatDate(h.date_time_start) === formatDate(h.date_time_end);

  return (
    <li className="flex flex-col gap-3 rounded-xl border border-gray-400 px-4 py-3 sm:flex-row sm:items-center">
      <div className="shrink-0 text-sm sm:w-36 sm:border-r sm:border-gray-400 sm:pr-4">
        <p>{formatDate(h.date_time_start)}</p>
        <p>
          {formatTime(h.date_time_start)} –{" "}
          {sameDay
            ? formatTime(h.date_time_end)
            : `${formatDate(h.date_time_end)} ${formatTime(h.date_time_end)}`}
        </p>
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold break-words">{h.destination}</p>
        {h.waypoints.length > 0 && (
          <p className="break-words">Waypoints: {h.waypoints.join(", ")}</p>
        )}
        <p className="break-words text-[#23404d]/70">{h.route}</p>
        <p>Party Size: {h.party_size}</p>
      </div>
      <div className="flex items-center justify-between gap-6 sm:justify-end">
        <span className="text-sm font-semibold text-[#2e6b3a]">
          {h.started ? "In progress" : "Registered"}
        </span>
        {!h.started && (
          <Link
            to={`/profile/hikes/${h.hike_id}/party`}
            className="text-sm font-semibold underline hover:text-[#1c3440]"
          >
            Edit Party
          </Link>
        )}
        <button type="button" onClick={onConfirm} className={primaryButton}>
          Confirm Safe Arrival
        </button>
      </div>
    </li>
  );
}

function ConfirmArrival({
  busy,
  onConfirm,
  onClose,
}: {
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={busy ? undefined : onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="arrival-title"
        className="w-full max-w-md rounded-xl bg-white p-6 text-center text-[#23404d] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="arrival-title" className="text-xl font-semibold">
          Confirm Safe Arrival?
        </h3>
        <p className="mt-2 text-sm">
          Are you sure you want to confirm safe arrival? The staff of the hut
          will no longer monitor your journey. Make sure you’re safe before
          confirming.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={outlineButton}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex cursor-pointer items-center justify-center rounded-lg bg-[#cc6000] px-5 py-2 text-sm font-semibold text-white transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Confirming..." : "Confirm Arrival"}
          </button>
        </div>
      </div>
    </div>
  );
}
