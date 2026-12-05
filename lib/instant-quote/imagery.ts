/**
 * The straight-down photo the instant quote measures: a square around the address at a known scale
 * (see frame.ts). Inside Cuyahoga County it is the county's own leaves-off aerial with the lot lines
 * drawn on top (sharper, and the lines tell the model which driveway is the customer's); anywhere
 * else, or when the county server is down, Esri World Imagery without lot lines.
 * Server only (uses sharp). Plain Node: no next/* imports.
 */
import { COUNTY_IMAGERY_URL, COUNTY_PARCELS_URL } from "../geo/map";
import { ESRI_IMAGERY_URL, frameExportUrl } from "./frame";

export { FRAME_FEET, FRAME_SQFT } from "./frame";

const FETCH_TIMEOUT_MS = 9_000;
/** A real aerial JPEG of this size is far bigger; anything smaller is an error tile or a blank frame. */
const MIN_IMAGE_BYTES = 8_000;

/** Rough box around Cuyahoga County: where the county's aerial and parcel layers have data. */
export function inCuyahoga(lat: number, lng: number): boolean {
  return lat >= 41.27 && lat <= 41.63 && lng >= -81.98 && lng <= -81.38;
}

async function fetchImage(f: typeof fetch, url: string): Promise<Uint8Array | null> {
  try {
    const res = await f(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), cache: "no-store" });
    if (!res.ok) return null;
    if (!(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

export type Aerial = {
  data: Uint8Array;
  mediaType: "image/jpeg";
  /** True when the county's lot lines were drawn over the photo. */
  hasLotLines: boolean;
  source: "county" | "esri";
};

/** The photo to measure, or null when no imagery server answered. Never throws. */
export async function fetchAerial(lat: number, lng: number, opts: { fetchImpl?: typeof fetch } = {}): Promise<Aerial | null> {
  const f = opts.fetchImpl ?? fetch;
  if (inCuyahoga(lat, lng)) {
    const [photo, lines] = await Promise.all([
      fetchImage(f, frameExportUrl(COUNTY_IMAGERY_URL, lat, lng, { format: "jpg" })),
      fetchImage(f, frameExportUrl(COUNTY_PARCELS_URL, lat, lng, { format: "png32", transparent: "true", layers: "show:0" })),
    ]);
    if (photo && photo.length >= MIN_IMAGE_BYTES) {
      if (lines) {
        try {
          const sharp = (await import("sharp")).default;
          const merged = await sharp(photo).composite([{ input: Buffer.from(lines) }]).jpeg({ quality: 85 }).toBuffer();
          return { data: new Uint8Array(merged), mediaType: "image/jpeg", hasLotLines: true, source: "county" };
        } catch (e) {
          console.warn("[instant-quote] could not draw lot lines on the photo:", e instanceof Error ? e.message : e);
        }
      }
      return { data: photo, mediaType: "image/jpeg", hasLotLines: false, source: "county" };
    }
  }
  const esri = await fetchImage(f, frameExportUrl(ESRI_IMAGERY_URL, lat, lng, { format: "jpg" }));
  if (esri && esri.length >= MIN_IMAGE_BYTES) return { data: esri, mediaType: "image/jpeg", hasLotLines: false, source: "esri" };
  return null;
}
