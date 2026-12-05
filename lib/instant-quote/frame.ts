/**
 * The square "frame" around an address that the instant quote photographs and measures: its size on
 * the ground and the imagery-server URL that draws it. Pure (no I/O), so the browser can use it too.
 */

/** Half the photo's side, in metres. 45 m each way = a 90 m (295 ft) square: a house lot plus its edges. */
const HALF_SIDE_M = 45;
const FEET_PER_M = 3.28084;
const M_PER_DEG_LAT = 111_320;

export const FRAME_PX = 1024;
/** Feet the photo covers on each side. */
export const FRAME_FEET = Math.round(2 * HALF_SIDE_M * FEET_PER_M);
export const FRAME_SQFT = FRAME_FEET * FRAME_FEET;

export const ESRI_IMAGERY_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";

/** WGS84 box, square on the ground (longitude degrees shrink with cos(lat)). */
export function frameBbox(lat: number, lng: number): [number, number, number, number] {
  const halfLat = HALF_SIDE_M / M_PER_DEG_LAT;
  const halfLng = halfLat / Math.cos((lat * Math.PI) / 180);
  const r = (n: number) => Math.round(n * 1e7) / 1e7;
  return [r(lng - halfLng), r(lat - halfLat), r(lng + halfLng), r(lat + halfLat)];
}

/** An ArcGIS MapServer `export` URL for the frame: one square image, north up. */
export function frameExportUrl(service: string, lat: number, lng: number, extra: Record<string, string>): string {
  const u = new URL(`${service.replace(/\/+$/, "")}/export`);
  u.searchParams.set("bbox", frameBbox(lat, lng).join(","));
  u.searchParams.set("bboxSR", "4326");
  u.searchParams.set("imageSR", "3857");
  u.searchParams.set("size", `${FRAME_PX},${FRAME_PX}`);
  for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, v);
  u.searchParams.set("f", "image");
  return u.toString();
}
