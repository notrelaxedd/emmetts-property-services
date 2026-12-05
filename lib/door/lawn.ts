/**
 * Lawn size from county records (`/door`, step 1): the rep types the address, we find the parcel and
 * read its turf area, so nobody eyeballs small / medium / large. Plain Node, service-role `Db`.
 *
 * The parcels table stores the house number (`address`: "20763") and the bare street name
 * (`street`: "STRATFORD", no "RD" / "AVE"). An address with no parcel on file returns null and the rep
 * picks the size by hand.
 */
import { normalizeAddress, streetOf } from "../canvass/county";
import { effectiveTurf, estimateTurf, tierFor } from "../canvass/quote";
import { DEFAULT_TIER_BOUNDS } from "../canvass/types";
import type { DoorSize } from "../db/types";
import { check } from "../ops/types";
import type { Db } from "../ops/types";

export type DoorLawn = {
  size: DoorSize;
  /** Mowable turf, whole square feet. */
  sqft: number;
  /** `traced`: someone outlined the lawn on the map. `estimate`: lot minus house and hardscape. */
  source: "traced" | "estimate";
};

const DIRECTIONS: Record<string, string> = { N: "NORTH", S: "SOUTH", E: "EAST", W: "WEST" };

/** "20763 Stratford Ave" → { number: "20763", street: "STRATFORD AVE" }; null when there is no house number or street. */
export function splitDoorStreet(input: string): { number: string; street: string } | null {
  const number = /^\s*(\d+)/.exec(input)?.[1];
  if (!number) return null;
  const words = streetOf(input).split(" ").filter(Boolean);
  if (words.length === 0 || /^\d+$/.test(words[0])) return null;
  // The county spells directions out ("EAST SHORELAND").
  if (words.length > 1 && DIRECTIONS[words[0]]) words[0] = DIRECTIONS[words[0]];
  return { number, street: words.join(" ") };
}

/** True when the typed street ("STRATFORD AVE") is the county's street ("STRATFORD"), whole words only. */
export function sameStreet(typed: string, county: string | null | undefined): boolean {
  const c = normalizeAddress(county);
  return c !== "" && (typed === c || typed.startsWith(`${c} `));
}

/** The lawn at a typed address, or null when the county has no parcel for it (or no lot size). */
export async function lookupDoorLawn(db: Db, street: string, city: string): Promise<DoorLawn | null> {
  const typed = splitDoorStreet(street);
  if (!typed) return null;
  const rows =
    check(
      await db
        .from("parcels")
        .select("street, city, lot_sqft, footprint_sqft, living_sqft, stories, turf_sqft_est, turf_sqft_traced")
        .eq("address", typed.number),
      "doorLawn(parcels)",
    ) ?? [];
  let matches = rows.filter((r) => sameStreet(typed.street, r.street));
  if (matches.length === 0) return null;
  // "EAST SHORELAND" beats "EAST" when both would match.
  const longest = Math.max(...matches.map((r) => normalizeAddress(r.street).length));
  matches = matches.filter((r) => normalizeAddress(r.street).length === longest);
  // The same number on the same street in two towns: the town decides.
  if (matches.length > 1) matches = matches.filter((r) => normalizeAddress(r.city) === normalizeAddress(city));
  if (matches.length !== 1) return null;
  const parcel = matches[0];

  const settings = check(await db.from("canvass_settings").select("tier_bounds, hardscape_pct").limit(1).maybeSingle(), "doorLawn(settings)");
  const traced = typeof parcel.turf_sqft_traced === "number" && parcel.turf_sqft_traced >= 0;
  const sqft = effectiveTurf(parcel) ?? estimateTurf(parcel, settings?.hardscape_pct ?? 0);
  const size = tierFor(sqft, settings?.tier_bounds ?? DEFAULT_TIER_BOUNDS);
  if (sqft === null || size === null) return null;
  return { size, sqft: Math.round(sqft), source: traced ? "traced" : "estimate" };
}
