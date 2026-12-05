import {useState} from "react";
import {Link, useNavigate} from "react-router";
import PageHeader from "../components/PageHeader";
import {copyWeek, getSlots} from "../../../api/slots";
import {toast} from "../../../components/popup";
import {weeksFrom, type Week} from "../lib/weeks";

// weeks to copy from: the last 8, the current one and the next 8
const SOURCE_WEEKS = weeksFrom(-8, 17);
const CURRENT_WEEK = SOURCE_WEEKS[8];
// weeks to copy to: only future weeks can be replaced (the backend refuses the others)
const TARGET_WEEKS = weeksFrom(1, 8);

const outlineButton =
  "cursor-pointer rounded-md border border-[#24414f] bg-white px-4 py-1.5 text-xs font-semibold text-[#24414f] transition hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50";
const orangeButton =
  "cursor-pointer rounded-md bg-[#cc6000] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#b35400] disabled:cursor-not-allowed disabled:opacity-50";

// MH-09: copy the slots (and their tables) of one week into other weeks
export default function RepeatWeeklySchedulePage() {
  const navigate = useNavigate();
  const [sourceMonday, setSourceMonday] = useState(CURRENT_WEEK.monday);
  const [targets, setTargets] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // target weeks that already have slots, waiting for the user to confirm
  const [toReplace, setToReplace] = useState<Week[] | null>(null);

  const source = SOURCE_WEEKS.find((w) => w.monday === sourceMonday)!;
  const targetWeeks = TARGET_WEEKS.filter((w) => w.monday !== sourceMonday);
  const chosen = targetWeeks.filter((w) => targets.has(w.monday));

  const toggle = (monday: string) =>
    setTargets((prev) => {
      const next = new Set(prev);
      if (next.has(monday)) next.delete(monday);
      else next.add(monday);
      return next;
    });

  // copies into every chosen week, one request each; a week with reservations
  // is refused by the backend and reported, the others still get copied
  const copyAll = async () => {
    setToReplace(null);
    setBusy(true);
    let copied = 0;
    for (const week of chosen) {
      try {
        await copyWeek(source.monday, week.monday);
        copied++;
      } catch (err) {
        toast.error(`Week ${week.number}: ${(err as Error).message}`);
      }
    }
    setBusy(false);
    if (copied > 0) {
      toast.success(
        `Copied week ${source.number} to ${copied} ${copied === 1 ? "week" : "weeks"}.`,
      );
      navigate("/admin/slots");
    }
  };

  const handleCopy = async () => {
    setBusy(true);
    try {
      // nothing to copy: one clear error instead of one per target week
      if ((await getSlots(source.start, source.end)).length === 0) {
        toast.error(`${source.label} has no slots to copy.`);
        setBusy(false);
        return;
      }
      const withSlots = await Promise.all(
        chosen.map(async (w) => ((await getSlots(w.start, w.end)).length > 0 ? w : null)),
      );
      const existing = withSlots.filter((w): w is Week => w !== null);
      if (existing.length > 0) {
        setBusy(false);
        setToReplace(existing);
        return;
      }
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
      return;
    }
    await copyAll();
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Repeat Weekly Schedule"
        subtitle="Select a source week and target weeks to repeat a weekly schedule."
        action={
          <Link to="/admin/slots" className={outlineButton}>
            Back
          </Link>
        }
      />

      <section className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm md:p-8">
        <div className="grid gap-8 md:grid-cols-2">
          <label className="flex flex-col gap-2">
            <span className="text-lg font-medium">Source Week</span>
            <select
              value={sourceMonday}
              onChange={(e) => setSourceMonday(e.target.value)}
              disabled={busy}
              className="cursor-pointer rounded-sm border border-gray-400 bg-white px-3 py-1.5 text-sm focus:border-[#24414f] focus:outline-none"
            >
              {SOURCE_WEEKS.map((w) => (
                <option key={w.monday} value={w.monday}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>

          <fieldset disabled={busy} className="flex flex-col gap-3">
            <legend className="text-lg font-medium">Target Weeks</legend>
            <p className="mt-2 text-sm">
              Select the weeks to copy the schedule to:
            </p>
            {targetWeeks.map((w) => (
              <label
                key={w.monday}
                className="flex cursor-pointer items-center gap-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={targets.has(w.monday)}
                  onChange={() => toggle(w.monday)}
                  className="h-3.5 w-3.5 cursor-pointer accent-[#24414f]"
                />
                {w.label}
              </label>
            ))}

            <button
              type="button"
              onClick={handleCopy}
              disabled={busy || chosen.length === 0}
              className={`${orangeButton} mt-4 self-end`}
            >
              {busy ? "Copying…" : "Copy Schedule"}
            </button>
          </fieldset>
        </div>
      </section>

      {toReplace && (
        <ConfirmReplace
          weeks={toReplace}
          source={source}
          onConfirm={copyAll}
          onClose={() => setToReplace(null)}
        />
      )}
    </div>
  );
}

function ConfirmReplace({
  weeks,
  source,
  onConfirm,
  onClose,
}: {
  weeks: Week[];
  source: Week;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const names = weeks.map((w) => w.label).join(", ");
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 px-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="replace-title"
        className="w-full max-w-md rounded-xl bg-white p-6 text-[#23404d] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="replace-title" className="text-lg font-bold text-[#cc6000]">
          Replace Existing Schedule?
        </h3>
        <p className="mt-2 text-sm">
          {names} already {weeks.length === 1 ? "has" : "have"} a configured
          schedule. Copying Week {source.number} will completely replace it.
          This cannot be undone.
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} className={outlineButton}>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className={orangeButton}>
            Replace and Copy
          </button>
        </div>
      </div>
    </div>
  );
}
