/**
 * Lawn size from county records (`/door`, step 1): the rep types the address, we find the parcel and
 * read its turf area, so nobody eyeballs small / medium / large. Plain Node, service-role `Db`.
 *
 * 1. Parcels already on file (pulled for canvassing) answer straight from the table.
 * 2. Anything else is fetched live from the county parcel layer by house number and town, matched on the
 *    street, and (when residential) saved to `parcels` so the next lookup is instant.
 * An address the county doesn't have, or a county outage, returns null and the rep picks the size by hand.
 *
 * The county stores the house number ("20763"), a bare street name ("STRATFORD", no "AVE") and sometimes a
 * separate direction ("W" + "117").
 */
import { normalizeAddress, parcelFromFeature, parcelLayerUrl, pulledParcelIsResidential, streetOf } from "../canvass/county";
import { countyColumns } from "../canvass/pull";
import { effectiveTurf, estimateTurf, tierFor } from "../canvass/quote";
import { getCanvassSettings } from "../canvass/settings";
import type { GeoFeature, ParcelGeom } from "../canvass/types";
import type { CanvassSettings, DoorSize } from "../db/types";
import { check } from "../ops/types";
import type { Db } from "../ops/types";

export type DoorLawn = {
  size: DoorSize;
  /** Mowable turf, whole square feet. */
  sqft: number;
  /** `traced`: someone outlined the lawn on the map. `estimate`: lot minus house and hardscape. */
  source: "traced" | "estimate";
};

export type DoorLawnOpts = { fetchImpl?: typeof fetch; now?: Date };

/** The rep is standing at the door: give up on the county quickly. */
const COUNTY_DOOR_TIMEOUT_MS = 8_000;

const DIRECTIONS: Record<string, string> = { NORTH: "N", SOUTH: "S", EAST: "E", WEST: "W" };

/** One spelling for comparing streets: "East Shoreland" → "E SHORELAND", "W 117th St" → "W 117 ST". */
export function streetKey(street: string | null | undefined): string {
  return normalizeAddress(street)
    .split(" ")
    .filter(Boolean)
    .map((w, i, all) => (i === 0 && all.length > 1 && DIRECTIONS[w] ? DIRECTIONS[w] : w.replace(/^(\d+)(ST|ND|RD|TH)$/, "$1")))
    .join(" ");
}

/** "20763 Stratford Ave" → { number: "20763", street: "STRATFORD AVE" }; null when there is no house number or street. */
export function splitDoorStreet(input: string): { number: string; street: string } | null {
  const number = /^\s*(\d+)/.exec(input)?.[1];
  if (!number) return null;
  const street = streetKey(streetOf(input));
  if (street === "" || /^\d+$/.test(street)) return null;
  return { number, street };
}

/** True when the typed street ("STRATFORD AVE") is the county's street ("STRATFORD"), whole words only. */
export function sameStreet(typed: string, county: string | null | undefined): boolean {
  const c = streetKey(county);
  return c !== "" && (typed === c || typed.startsWith(`${c} `));
}

/** The county's street with its direction, when the layer keeps one apart ("W" + "117" → "W 117"). */
function countyStreet(row: { street: string | null; raw?: unknown }): string {
  const raw = row.raw && typeof row.raw === "object" ? (row.raw as Record<string, unknown>) : {};
  const key = Object.keys(raw).find((k) => /pre_?dir/i.test(k));
  const dir = key && typeof raw[key] === "string" ? (raw[key] as string).trim() : "";
  return dir ? `${dir} ${row.street ?? ""}` : (row.street ?? "");
}

/** The one row that is the typed address, or null when none or several are. */
function pickParcel<T extends { street: string | null; city: string | null; raw?: unknown }>(rows: T[], typedStreet: string, city: string): T | null {
  let matches = rows.filter((r) => sameStreet(typedStreet, countyStreet(r)));
  if (matches.length === 0) return null;
  // "E SHORELAND" beats "E" when both would match.
  const longest = Math.max(...matches.map((r) => streetKey(countyStreet(r)).length));
  matches = matches.filter((r) => streetKey(countyStreet(r)).length === longest);
  // The same number on the same street in two towns: the town decides.
  if (matches.length > 1) matches = matches.filter((r) => normalizeAddress(r.city) === normalizeAddress(city));
  return matches.length === 1 ? matches[0] : null;
}

function lawnOf(sqft: number | null, source: DoorLawn["source"], settings: Pick<CanvassSettings, "tier_bounds">): DoorLawn | null {
  const size = tierFor(sqft, settings.tier_bounds);
  return sqft === null || size === null ? null : { size, sqft: Math.round(sqft), source };
}

/** The `where` for the county layer: this house number, in this town when the layer has a town field. */
export function countyAddressWhere(map: CanvassSettings["parcel_field_map"], number: string, city: string): string | null {
  const field = (name: string | null | undefined) => (name && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : null);
  const addr = field(map.site_address?.field);
  if (!addr || !/^\d+$/.test(number)) return null;
  const numeric = /Integer|Double|Single/.test(map.layer_fields?.find((f) => f.name === addr)?.type ?? "");
  const parts = [numeric ? `${addr} = ${number}` : `${addr} = '${number}'`];
  const cityField = field(map.site_city?.field);
  // normalizeAddress leaves only A–Z, 0–9 and spaces, so the value is safe inside the quotes.
  const town = normalizeAddress(city);
  if (cityField && town) parts.push(`UPPER(${cityField}) = '${town}'`);
  return parts.join(" AND ");
}

/** Asks the county for the typed address. Saves a residential parcel to `parcels`; returns its county columns. */
async function fetchCountyParcel(db: Db, typed: { number: string; street: string }, city: string, settings: CanvassSettings, opts: DoorLawnOpts) {
  const map = settings.parcel_field_map;
  const where = countyAddressWhere(map, typed.number, city);
  if (!where || !map.parcel_id?.field) return null;
  const params = new URLSearchParams({ f: "geojson", where, outFields: "*", returnGeometry: "true", outSR: "4326", resultRecordCount: "200" });
  const res = await (opts.fetchImpl ?? fetch)(`${parcelLayerUrl()}/query?${params}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(COUNTY_DOOR_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`county address query ${res.status}`);
  const json = (await res.json()) as { features?: GeoFeature<ParcelGeom | null>[]; error?: { message?: string } };
  if (json.error) throw new Error(`county address query: ${json.error.message ?? "error"}`);
  const inputs = (json.features ?? []).map((f) => parcelFromFeature(f, map)).filter((p): p is NonNullable<typeof p> => p !== null);
  const input = pickParcel(inputs, typed.street, city);
  if (!input) return null;
  const cols = countyColumns(input, settings, opts.now ?? new Date());

  // Keep it, like a canvass pull would: only homes, and never over a row that is already there.
  if (pulledParcelIsResidential(input.land_use, settings.residential_land_use_prefixes, !!map.land_use?.field)) {
    try {
      const existing = check(await db.from("parcels").select("id").eq("parcel_id", cols.parcel_id).maybeSingle(), "doorLawn(existing)");
      if (!existing) check(await db.from("parcels").insert(cols), "doorLawn(save)");
    } catch (e) {
      console.error(`[door] parcel ${cols.parcel_id} not saved:`, e instanceof Error ? e.message : e);
    }
  }
  return cols;
}

/** The lawn at a typed address, or null when the county has no parcel for it (or no lot size). */
export async function lookupDoorLawn(db: Db, street: string, city: string, opts: DoorLawnOpts = {}): Promise<DoorLawn | null> {
  const typed = splitDoorStreet(street);
  if (!typed) return null;
  const settings = await getCanvassSettings(db);

  const rows =
    check(
      await db
        .from("parcels")
        .select("street, city, lot_sqft, footprint_sqft, living_sqft, stories, turf_sqft_est, turf_sqft_traced, raw")
        .eq("address", typed.number),
      "doorLawn(parcels)",
    ) ?? [];
  const onFile = pickParcel(rows, typed.street, city);
  if (onFile) {
    const traced = typeof onFile.turf_sqft_traced === "number" && onFile.turf_sqft_traced >= 0;
    return lawnOf(effectiveTurf(onFile) ?? estimateTurf(onFile, settings.hardscape_pct), traced ? "traced" : "estimate", settings);
  }

  const fetched = await fetchCountyParcel(db, typed, city, settings, opts);
  return fetched ? lawnOf(fetched.turf_sqft_est, "estimate", settings) : null;
}
