import {formatDate, formatTime} from "../../../lib/slotTime";
import type {ActiveHike, HikePerson} from "../../../types";

// "3 Dec 2026, 07:30"
export const dateTime = (iso: string) => `${formatDate(iso)}, ${formatTime(iso)}`;

// The backend stores 1 when no size was given, so a lone hiker with no
// companions cannot be told apart from a size that was never entered.
// "4 (2 known companions)", or "4 people (2 known companions)" with withUnit
export const partySizeText = (
  hike: Pick<ActiveHike, "party_size" | "people">,
  withUnit = false,
) => {
  if (hike.party_size <= 1 && hike.people.length === 0) return "Not specified";
  const size = withUnit
    ? `${hike.party_size} ${hike.party_size === 1 ? "person" : "people"}`
    : String(hike.party_size);
  const known = hike.people.length;
  return `${size} (${known} known ${known === 1 ? "companion" : "companions"})`;
};

// "Lucia Bianchi, +39 3297927791" or "Luca Verde, –"
export const personText = (p: HikePerson) =>
  `${p.name} ${p.surname}, ${p.phone || "–"}`;

export const isOverdue = (hike: Pick<ActiveHike, "date_time_end">, now: number) =>
  new Date(hike.date_time_end).getTime() < now;

// MH-24: 2 hours past the expected return the hiker is considered missing,
// the same moment the backend raises the first alert
export const MISSING_AFTER_MS = 2 * 60 * 60 * 1000;

export const isMissing = (hike: Pick<ActiveHike, "date_time_end">, now: number) =>
  new Date(hike.date_time_end).getTime() + MISSING_AFTER_MS <= now;
