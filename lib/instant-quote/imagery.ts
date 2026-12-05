/**
 * The straight-down photo the instant quote measures: a square around the address at a known scale
 * (see frame.ts). Inside Cuyahoga County it is the county's own leaves-off aerial with the lot lines
 * drawn on top (sharper, and the lines tell the model which driveway is the customer's); anywhere
 * else, or when the county server is down, Esri World Imagery without lot lines.
 * Server only (uses sharp). Plain Node: no next/* imports.
 */
import { COUNTY_IMAGERY_URL, COUNTY_PARCELS_URL } from "../geo/map";
import { ESRI_IMAGERY_URL, FRAME_PX, frameBbox, frameExportUrl, mercatorPx } from "./frame";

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
  const esri = await esriFrame(f, lat, lng);
  if (esri && esri.length >= MIN_IMAGE_BYTES) return { data: esri, mediaType: "image/jpeg", hasLotLines: false, source: "esri" };
  return null;
}

const TILE_PX = 256;
const ESRI_ZOOM = 19;

/**
 * The frame from Esri World Imagery. That service only hands out its cached map tiles (its `export`
 * endpoint answers 500), so fetch the few tiles the frame touches, lay them side by side and cut the
 * frame out. Null when any tile is missing: a photo with a hole in it would be measured wrong.
 */
async function esriFrame(f: typeof fetch, lat: number, lng: number): Promise<Uint8Array | null> {
  try {
    const [west, south, east, north] = frameBbox(lat, lng);
    const nw = mercatorPx(north, west, ESRI_ZOOM);
    const se = mercatorPx(south, east, ESRI_ZOOM);
    const tx0 = Math.floor(nw.x / TILE_PX);
    const ty0 = Math.floor(nw.y / TILE_PX);
    const tx1 = Math.floor(se.x / TILE_PX);
    const ty1 = Math.floor(se.y / TILE_PX);
    const jobs: Promise<{ input: Buffer; left: number; top: number } | null>[] = [];
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        jobs.push(
          fetchImage(f, `${ESRI_IMAGERY_URL}/tile/${ESRI_ZOOM}/${ty}/${tx}`).then((tile) =>
            tile ? { input: Buffer.from(tile), left: (tx - tx0) * TILE_PX, top: (ty - ty0) * TILE_PX } : null,
          ),
        );
      }
    }
    if (jobs.length > 36) return null;
    const tiles = await Promise.all(jobs);
    if (tiles.some((t) => t === null)) return null;

    const sharp = (await import("sharp")).default;
    const sheet = await sharp({
      create: { width: (tx1 - tx0 + 1) * TILE_PX, height: (ty1 - ty0 + 1) * TILE_PX, channels: 3, background: "#000" },
    })
      .composite(tiles as { input: Buffer; left: number; top: number }[])
      .png()
      .toBuffer();
    const side = Math.max(1, Math.round(Math.min(se.x - nw.x, se.y - nw.y)));
    const out = await sharp(sheet)
      .extract({ left: Math.round(nw.x - tx0 * TILE_PX), top: Math.round(nw.y - ty0 * TILE_PX), width: side, height: side })
      .resize(FRAME_PX, FRAME_PX)
      .jpeg({ quality: 88 })
      .toBuffer();
    return new Uint8Array(out);
  } catch (e) {
    console.warn("[instant-quote] could not build the Esri photo:", e instanceof Error ? e.message : e);
    return null;
  }
}
