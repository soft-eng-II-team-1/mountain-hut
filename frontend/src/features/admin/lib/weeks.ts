import {toInputDate} from "../../../lib/slotTime";

// A Monday-to-Sunday week, in local (hut) time
export type Week = {
  // "YYYY-MM-DD" of its Monday, the format POST /api/slots/copy-week expects
  monday: string;
  start: Date;
  // start of the next Monday (exclusive)
  end: Date;
  number: number;
  label: string;
};

const addDays = (d: Date, days: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

// Monday 00:00 of the week containing `d`
const mondayOf = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

// ISO 8601 week number (the week with the year's first Thursday is week 1)
const isoWeekNumber = (monday: Date) => {
  const thursday = addDays(monday, 3);
  const firstThursday = new Date(thursday.getFullYear(), 0, 4);
  const firstMonday = mondayOf(firstThursday);
  return (
    1 + Math.round((thursday.getTime() - addDays(firstMonday, 3).getTime()) / (7 * 864e5))
  );
};

const fmt = (d: Date, withYear: boolean) =>
  d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(withYear ? {year: "numeric"} : {}),
  });

const toWeek = (start: Date): Week => {
  const end = addDays(start, 7);
  const sunday = addDays(start, 6);
  const number = isoWeekNumber(start);
  return {
    monday: toInputDate(start),
    start,
    end,
    number,
    // "Week 45 (2 Nov - 8 Nov 2026)"
    label: `Week ${number} (${fmt(start, start.getFullYear() !== sunday.getFullYear())} - ${fmt(sunday, true)})`,
  };
};

// `count` consecutive weeks, the first one `offset` weeks from the current week
export const weeksFrom = (offset: number, count: number): Week[] => {
  const current = mondayOf(new Date());
  return Array.from({length: count}, (_, i) =>
    toWeek(addDays(current, 7 * (offset + i))),
  );
};
