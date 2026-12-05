/**
 * The start times a rep can offer at the door (`/door`, step 3). Pure: no I/O.
 *
 * A time is free when the job STARTS inside that weekday's bookable hours, has not already passed,
 * and its whole length overlaps nothing on the calendar. One job at a time: any job on the calendar
 * blocks the time for every rep, so two reps can never sell the same slot.
 */
import type { DoorHours } from "../db/types";
import { overlaps } from "../scheduler/capacity";
import type { Interval } from "../scheduler/types";
import { addDays, localDate, parseHHMM, weekdayOf, zonedToUtc } from "../scheduler/time";

export type DoorSlot = {
  /** Local "HH:MM" (24 h). */
  time: string;
  /** "3:30 pm". */
  label: string;
  free: boolean;
};

export type DoorDay = {
  /** Local "YYYY-MM-DD". */
  date: string;
  /** "Sat". */
  dow: string;
  /** Day of the month. */
  day: number;
  /** "Sat, Dec 12". */
  label: string;
  slots: DoorSlot[];
  /** How many of the slots are free. */
  free: number;
};

export type DoorDaysInput = {
  now: Date;
  hours: DoorHours;
  /** Minutes between start times. */
  slotStep: number;
  daysAhead: number;
  /** Length of the job being booked. */
  minutes: number;
  /** Everything already on the calendar. */
  busy: Interval[];
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Minutes after midnight → "HH:MM". */
export function hhmm(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** "15:30" → "3:30 pm". */
export function timeLabel(time: string): string {
  const m = parseHHMM(time);
  const h = Math.floor(m / 60);
  return `${h % 12 === 0 ? 12 : h % 12}:${pad(m % 60)} ${h < 12 ? "am" : "pm"}`;
}

function dayParts(date: string): { dow: string; day: number; label: string } {
  const [y, mo, d] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d));
  const fmt = (o: Intl.DateTimeFormatOptions) => utc.toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
  return { dow: fmt({ weekday: "short" }), day: d, label: fmt({ weekday: "short", month: "short", day: "numeric" }) };
}

/** The window for one local date, in minutes after midnight, or null when the day is closed or the row is bad. */
export function windowFor(hours: DoorHours, date: string): { start: number; end: number } | null {
  const w = hours[String(weekdayOf(date))];
  if (!w) return null;
  try {
    const start = parseHHMM(w.start);
    const end = parseHHMM(w.end);
    return end > start ? { start, end } : null;
  } catch {
    return null;
  }
}

/** The UTC interval a job of `minutes` takes when it starts at local `date` `time`. */
export function slotInterval(date: string, time: string, minutes: number): Interval {
  const start = zonedToUtc(date, time).getTime();
  return { start, end: start + minutes * 60_000 };
}

/** Why a slot can't be booked, or null when it can. The server runs this again right before saving. */
export function slotProblem(input: Omit<DoorDaysInput, "daysAhead" | "slotStep"> & { date: string; time: string }): string | null {
  const w = windowFor(input.hours, input.date);
  let startMin: number;
  try {
    startMin = parseHHMM(input.time);
  } catch {
    return "Pick a time.";
  }
  if (!w || startMin < w.start || startMin >= w.end) return "That time is outside the hours we book.";
  const iv = slotInterval(input.date, input.time, input.minutes);
  if (iv.start <= input.now.getTime()) return "That time has already passed.";
  if (overlaps(input.busy, iv.start, iv.end)) return "That time was just taken. Pick another.";
  return null;
}

/** Every open day in the next `daysAhead` days (today first), with its start times marked free or booked. */
export function doorDays(input: DoorDaysInput): DoorDay[] {
  const step = Math.max(5, Math.round(input.slotStep));
  const today = localDate(input.now);
  const out: DoorDay[] = [];
  for (let i = 0; i < input.daysAhead; i++) {
    const date = addDays(today, i);
    const w = windowFor(input.hours, date);
    if (!w) continue;
    const slots: DoorSlot[] = [];
    for (let m = w.start; m < w.end; m += step) {
      const time = hhmm(m);
      slots.push({ time, label: timeLabel(time), free: slotProblem({ ...input, date, time }) === null });
    }
    // Today with every time already gone is noise.
    if (i === 0 && slots.every((s) => zonedToUtc(date, s.time).getTime() <= input.now.getTime())) continue;
    out.push({ date, ...dayParts(date), slots, free: slots.filter((s) => s.free).length });
  }
  return out;
}
