/**
 * Address point → the house itself. Geocoders put a street address on the road in front of the lot;
 * the instant quote wants the camera (and the photo the AI measures) centred on the roof.
 *
 *   1. In Cuyahoga County, find the tax parcel: the one whose address matches, else the one the point
 *      sits in. Then the largest building footprint on that parcel; no footprint → the parcel's middle.
 *   2. Anywhere else (or no parcel found): the building footprint nearest the point, if one is close.
 *   3. Nothing found: the point we were given.
 *
 * Both lookups are public ArcGIS layers (no key). Every step fails soft: a slow or broken service
 * just means the visitor sees the geocoder's point, as before. Plain Node: no next/* imports.
 */

import { inCuyahoga } from "./imagery";

/** Cuyahoga County tax parcels (polygons + site address). */
const PARCELS_URL = "https://gis.cuyahogacounty.gov/server/rest/services/CCFO/Parcel_Fabric_Taxparcels/FeatureServer/0";
/** Building footprints for the whole US (Microsoft's open dataset, hosted by Esri). */
const BUILDINGS_URL = "https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/MSBFP2/FeatureServer/0";

const PARCEL_SEARCH_M = 60;
const BUILDING_SEARCH_M = 40;
const TIMEOUT_MS = 4000;
/** Anything smaller is a shed, not the house. */
const MIN_HOUSE_SQFT = 400;

export type LngLat = [number, number];
export type Ring = LngLat[];
/**
 * What the county auditor has on file for the lot. Property facts only: the parcel layer also carries
 * owner names, mailing addresses and tax bills, which are never requested (see AUDITOR_FIELDS).
 */
export type AuditorFacts = {
  lot_sqft: number | null;
  lot_acres: number | null;
  /** e.g. "1-FAMILY PLATTED LOT". */
  land_use: string | null;
  /** e.g. "RESIDENTIAL". */
  property_class: string | null;
  living_sqft: number | null;
  stories: number | null;
  year_built: number | null;
  /** e.g. "ATTACHED". */
  garage_type: string | null;
  /** Cars the garage holds. */
  garage_cars: number | null;
  /** Feet of the lot along the street. */
  frontage_ft: number | null;
  /** Outline of the house on the lot from the building-footprint map, when one is mapped. */
  building_footprint_sqft: number | null;
};

export type HouseSpot = {
  lat: number;
  lng: number;
  snappedTo: "building" | "parcel" | "none";
  auditor: AuditorFacts | null;
  /** The lot's outline from the county parcel map ([lng, lat] corners), for drawing on the visitor's map. */
  lot: Ring | null;
};

const MAX_LOT_POINTS = 300;

/** The parcel ring trimmed for the wire: ~10 cm precision, and thinned if a surveyor went overboard. */
export function lotOutline(ring: Ring): Ring {
  const step = Math.ceil(ring.length / MAX_LOT_POINTS);
  const kept = step > 1 ? ring.filter((_, i) => i % step === 0) : ring;
  return kept.map(([x, y]) => [Math.round(x * 1e6) / 1e6, Math.round(y * 1e6) / 1e6] as LngLat);
}

const AUDITOR_FIELDS = [
  "par_addr_all",
  "parcel_lot_size",
  "parcel_acreage",
  "tax_luc_description",
  "prop_class_desc",
  "total_res_liv_area",
  "max_res_heights",
  "max_age",
  "garage_type",
  "garage_capacity",
  "total_legal_front",
].join(",");

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number.parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null);

/** One parcel's attributes → the facts we use. Zero and blank mean "not on file". */
export function auditorFromAttributes(a: Record<string, unknown>, footprintSqft: number | null = null): AuditorFacts {
  const acres = num(a.parcel_acreage);
  const year = num(a.max_age);
  return {
    lot_sqft: num(a.parcel_lot_size) ?? (acres === null ? null : Math.round(acres * 43_560)),
    lot_acres: acres ?? (num(a.parcel_lot_size) === null ? null : Math.round((num(a.parcel_lot_size)! / 43_560) * 1000) / 1000),
    land_use: str(a.tax_luc_description),
    property_class: str(a.prop_class_desc),
    living_sqft: num(a.total_res_liv_area),
    stories: num(a.max_res_heights),
    year_built: year !== null && year >= 1700 && year <= 2100 ? Math.round(year) : null,
    garage_type: str(a.garage_type),
    garage_cars: num(a.garage_capacity),
    frontage_ft: num(a.total_legal_front),
    building_footprint_sqft: footprintSqft === null ? null : Math.round(footprintSqft / 10) * 10,
  };
}

type Feature = { attributes?: Record<string, unknown>; geometry?: { rings?: number[][][] } };

// ---------- geometry (pure) ----------

const M_PER_DEG_LAT = 111_320;
const SQFT_PER_SQM = 10.7639;

/** Signed area (deg²) and centroid of one ring, by the shoelace formula. */
function ringMoments(ring: Ring): { area: number; cx: number; cy: number } {
  if (ring.length === 0) return { area: 0, cx: 0, cy: 0 };
  // Work relative to the first corner: a house is ~0.0001° across at longitude -81, and the raw
  // products would lose all their precision to cancellation.
  const [ox, oy] = ring[0];
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x0 = ring[j][0] - ox;
    const y0 = ring[j][1] - oy;
    const x1 = ring[i][0] - ox;
    const y1 = ring[i][1] - oy;
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  a /= 2;
  if (Math.abs(a) < 1e-14) {
    // Degenerate ring: fall back to the average of its corners.
    const n = ring.length || 1;
    return { area: 0, cx: ring.reduce((s, p) => s + p[0], 0) / n, cy: ring.reduce((s, p) => s + p[1], 0) / n };
  }
  return { area: a, cx: ox + cx / (6 * a), cy: oy + cy / (6 * a) };
}

/** The outer ring of an ArcGIS polygon: its biggest ring. */
export function outerRing(rings: number[][][] | undefined): Ring | null {
  let best: Ring | null = null;
  let bestArea = -1;
  for (const r of rings ?? []) {
    if (r.length < 3) continue;
    const ring = r.map((p) => [p[0], p[1]] as LngLat);
    const area = Math.abs(ringMoments(ring).area);
    if (area > bestArea) {
      best = ring;
      bestArea = area;
    }
  }
  return best;
}

export function ringCentroid(ring: Ring): { lat: number; lng: number } {
  const m = ringMoments(ring);
  return { lat: m.cy, lng: m.cx };
}

export function ringAreaSqft(ring: Ring): number {
  const m = ringMoments(ring);
  const mPerDegLng = M_PER_DEG_LAT * Math.cos((m.cy * Math.PI) / 180);
  return Math.abs(m.area) * M_PER_DEG_LAT * mPerDegLng * SQFT_PER_SQM;
}

export function pointInRing(lat: number, lng: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dy = (a.lat - b.lat) * M_PER_DEG_LAT;
  const dx = (a.lng - b.lng) * M_PER_DEG_LAT * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

// ---------- address matching (pure) ----------

const DIRECTIONS = new Set(["N", "S", "E", "W", "NE", "NW", "SE", "SW", "NORTH", "SOUTH", "EAST", "WEST"]);

/** "21011 W. Avalon Dr, Rocky River" → { number: "21011", street: "AVALON" }. Null when there's no house number. */
export function addressKey(address: string): { number: string; street: string } | null {
  const words = address
    .toUpperCase()
    .split(",")[0]
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2 || !/^\d+[A-Z]?$/.test(words[0])) return null;
  const street = words.slice(1).find((w) => !DIRECTIONS.has(w));
  return street ? { number: words[0].replace(/[A-Z]$/, ""), street } : null;
}

export function sameAddress(a: string, b: string): boolean {
  const ka = addressKey(a);
  const kb = addressKey(b);
  return !!ka && !!kb && ka.number === kb.number && ka.street === kb.street;
}

// ---------- choosing (pure) ----------

export type ParcelCandidate = { address: string; ring: Ring; attributes?: Record<string, unknown> };

/** The visitor's parcel: the address match, else the one the point is inside. Never a guess between neighbours. */
export function pickParcel(parcels: ParcelCandidate[], lat: number, lng: number, address: string): ParcelCandidate | null {
  const byAddress = parcels.filter((p) => sameAddress(p.address, address));
  if (byAddress.length > 0) {
    // Several parcels can share an address (a split lot): take the one nearest the point.
    return byAddress.reduce((best, p) => (metersBetween(ringCentroid(p.ring), { lat, lng }) < metersBetween(ringCentroid(best.ring), { lat, lng }) ? p : best));
  }
  return parcels.find((p) => pointInRing(lat, lng, p.ring)) ?? null;
}

/** The house on a parcel: the largest footprint whose middle is on the lot. */
export function pickBuildingOnParcel(buildings: Ring[], parcel: Ring): Ring | null {
  let best: Ring | null = null;
  let bestArea = 0;
  for (const b of buildings) {
    const c = ringCentroid(b);
    if (!pointInRing(c.lat, c.lng, parcel)) continue;
    const area = ringAreaSqft(b);
    if (area >= MIN_HOUSE_SQFT && area > bestArea) {
      best = b;
      bestArea = area;
    }
  }
  return best;
}

/** No parcel to go on: the house-sized footprint nearest the point. */
export function pickNearestBuilding(buildings: Ring[], lat: number, lng: number): Ring | null {
  let best: Ring | null = null;
  let bestDist = Infinity;
  for (const b of buildings) {
    if (ringAreaSqft(b) < MIN_HOUSE_SQFT) continue;
    const d = metersBetween(ringCentroid(b), { lat, lng });
    if (d < bestDist) {
      best = b;
      bestDist = d;
    }
  }
  return best;
}

// ---------- lookups ----------

function nearUrl(layer: string, lat: number, lng: number, meters: number, outFields: string): string {
  const u = new URL(`${layer}/query`);
  u.searchParams.set("f", "json");
  u.searchParams.set("geometry", `${lng},${lat}`);
  u.searchParams.set("geometryType", "esriGeometryPoint");
  u.searchParams.set("inSR", "4326");
  u.searchParams.set("spatialRel", "esriSpatialRelIntersects");
  u.searchParams.set("distance", String(meters));
  u.searchParams.set("units", "esriSRUnit_Meter");
  u.searchParams.set("outFields", outFields);
  u.searchParams.set("returnGeometry", "true");
  u.searchParams.set("outSR", "4326");
  return u.toString();
}

async function query(f: typeof fetch, url: string): Promise<Feature[]> {
  const res = await f(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${res.status}`);
  const json = (await res.json()) as { error?: { message?: string }; features?: Feature[] };
  if (json.error) throw new Error(json.error.message ?? "arcgis error");
  return json.features ?? [];
}

const rings = (features: Feature[]): Ring[] => features.map((ft) => outerRing(ft.geometry?.rings)).filter((r): r is Ring => r !== null);

async function soft<T>(what: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    console.warn(`[instant-quote] ${what} lookup failed:`, e instanceof Error ? e.message : e);
    return fallback;
  }
}

export async function findHouse(q: { lat: number; lng: number; address: string }, opts: { fetchImpl?: typeof fetch } = {}): Promise<HouseSpot> {
  const f = opts.fetchImpl ?? fetch;
  const { lat, lng, address } = q;

  // Both at once: the buildings search is wide enough to cover a normal lot from the street.
  const [parcelFeatures, nearBuildings] = await Promise.all([
    inCuyahoga(lat, lng) ? soft("parcel", () => query(f, nearUrl(PARCELS_URL, lat, lng, PARCEL_SEARCH_M, AUDITOR_FIELDS)), []) : Promise.resolve([]),
    soft("building", () => query(f, nearUrl(BUILDINGS_URL, lat, lng, BUILDING_SEARCH_M, "OBJECTID")), []),
  ]);

  const parcels: ParcelCandidate[] = [];
  for (const ft of parcelFeatures) {
    const ring = outerRing(ft.geometry?.rings);
    if (ring) parcels.push({ address: String(ft.attributes?.par_addr_all ?? ""), ring, attributes: ft.attributes ?? {} });
  }
  const parcel = pickParcel(parcels, lat, lng, address);

  if (parcel) {
    const middle = ringCentroid(parcel.ring);
    let onLot = pickBuildingOnParcel(rings(nearBuildings), parcel.ring);
    // A deep lot can put the house past the first search: look again from the middle of the lot.
    if (!onLot) {
      const more = await soft("building", () => query(f, nearUrl(BUILDINGS_URL, middle.lat, middle.lng, BUILDING_SEARCH_M, "OBJECTID")), []);
      onLot = pickBuildingOnParcel(rings(more), parcel.ring);
    }
    const auditor = auditorFromAttributes(parcel.attributes ?? {}, onLot ? ringAreaSqft(onLot) : null);
    const lot = lotOutline(parcel.ring);
    if (onLot) return { ...ringCentroid(onLot), snappedTo: "building", auditor, lot };
    return { ...middle, snappedTo: "parcel", auditor, lot };
  }

  const nearest = pickNearestBuilding(rings(nearBuildings), lat, lng);
  if (nearest) return { ...ringCentroid(nearest), snappedTo: "building", auditor: null, lot: null };
  return { lat, lng, snappedTo: "none", auditor: null, lot: null };
}
