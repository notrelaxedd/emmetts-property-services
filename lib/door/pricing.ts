/**
 * Door prices: what a rep quotes on `/door`, by lawn size. Pure: no I/O.
 * The prices live on each service (`services.door_prices`) and are edited at /admin/door.
 * A service with no price for the picked size is "Quote on site": the owner prices that line afterwards.
 */
import type { DoorPrices, DoorSize, MinutesRule } from "../db/types";
import { estimateMinutes, moneyRound } from "../pricing";

/** Lawn sizes a rep picks from. `acres` is a typical lot for the tier, used only to estimate the job's length. */
export const DOOR_SIZES: readonly { key: DoorSize; label: string; hint: string; acres: number }[] = [
  { key: "small", label: "Small", hint: "under 4,000 sq ft", acres: 0.1 },
  { key: "medium", label: "Medium", hint: "4,000 to 8,000", acres: 0.2 },
  { key: "large", label: "Large", hint: "8,000 to 12,000", acres: 0.3 },
  { key: "xl", label: "XL", hint: "over 12,000", acres: 0.45 },
];

const SIZE_KEYS = DOOR_SIZES.map((s) => s.key);

export function isDoorSize(v: unknown): v is DoorSize {
  return typeof v === "string" && (SIZE_KEYS as string[]).includes(v);
}

/** The price for a size, or null when it is not set. */
export function doorPriceFor(prices: DoorPrices | null | undefined, size: DoorSize): number | null {
  const p = prices?.[size];
  return typeof p === "number" && Number.isFinite(p) && p >= 0 ? p : null;
}

/** Keeps only real prices (finite, 0 to 100,000), rounded to cents. Anything else is dropped = "Quote on site". */
export function cleanDoorPrices(input: Partial<Record<DoorSize, unknown>> | null | undefined): DoorPrices {
  const out: DoorPrices = {};
  for (const key of SIZE_KEYS) {
    const raw = input?.[key];
    if (raw === null || raw === undefined || raw === "") continue;
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[$,\s]/g, ""));
    if (Number.isFinite(n) && n >= 0 && n <= 100_000) out[key] = moneyRound(n);
  }
  return out;
}

/** On-site minutes for a service on a lawn of this size. */
export function doorMinutes(rule: MinutesRule, size: DoorSize): number {
  const acres = DOOR_SIZES.find((s) => s.key === size)?.acres ?? null;
  return estimateMinutes(rule, acres, null);
}

/** Minutes for every size, so the phone can total a job's length without the rule. */
export function doorMinutesBySize(rule: MinutesRule): Record<DoorSize, number> {
  return Object.fromEntries(SIZE_KEYS.map((k) => [k, doorMinutes(rule, k)])) as Record<DoorSize, number>;
}

export type DoorTotal = { known: number; unpriced: number; text: string };

/** The total a rep reads out: "$70", "$40 + quote on site", "Quote on site". */
export function doorTotal(prices: (number | null)[]): DoorTotal {
  const known = moneyRound(prices.reduce<number>((sum, p) => sum + (p ?? 0), 0));
  const priced = prices.filter((p) => p !== null).length;
  const unpriced = prices.length - priced;
  const money = `$${Number.isInteger(known) ? known : known.toFixed(2)}`;
  const text = prices.length === 0 ? "Nothing picked" : priced === 0 ? "Quote on site" : unpriced === 0 ? money : `${money} + quote on site`;
  return { known, unpriced, text };
}
