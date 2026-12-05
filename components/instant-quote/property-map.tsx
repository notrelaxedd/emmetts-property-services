"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as MapLibreMap, Marker } from "maplibre-gl";
import { ESRI_IMAGERY_URL, tileUrlAt } from "@/lib/instant-quote/frame";
import { cn } from "@/lib/utils";

/**
 * The instant quote's picture: a slowly turning satellite globe that flies down to the visitor's roof
 * once we know where it is. MapLibre draws it (globe projection, no key) over Esri World Imagery, the
 * same tiles the owner console's satellite maps use. Up close inside Cuyahoga County the county's own
 * 2025 aerial takes over (about four times the detail), and the lot's outline from the county parcel
 * map is drawn on top. Decorative for assistive tech: the panel beside it says everything in text. If
 * WebGL isn't available it falls back to one still photo of the lot.
 */

const SAT_TILES =
  process.env.NEXT_PUBLIC_SATELLITE_TILE_URL || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

/** Where the globe faces while it waits: North America, tipped so Ohio rides near the middle. */
const START = { lng: -81.84, lat: 28 };
/** Cuyahoga County's 2025 aerial: cached tiles down to level 21, served with CORS for any origin. */
const COUNTY_TILES = "https://gis.cuyahogacounty.gov/server/rest/services/IMAGERY/2025_Fall_Aerial/MapServer/tile/{z}/{y}/{x}";
/** [west, south, east, north] of the county aerial's coverage. */
const COUNTY_BOUNDS: [number, number, number, number] = [-81.971, 41.275, -81.372, 41.63];
const inCounty = (lat: number, lng: number) => lng > COUNTY_BOUNDS[0] && lng < COUNTY_BOUNDS[2] && lat > COUNTY_BOUNDS[1] && lat < COUNTY_BOUNDS[3];

/** Close enough to fill the card with the house and its driveway, not so close the photo goes soft. */
const HOUSE_ZOOM = 18.1;
/** The county aerial stays sharp further in, so a house without a lot outline gets a closer look there. */
const COUNTY_HOUSE_ZOOM = 19.1;
/** How far a lot outline may pull the camera in or out. */
const LOT_ZOOM = { min: 17.4, max: 20.2 };
/** Card pixels kept clear around the lot outline: more top and bottom, where the address label sits over the photo. */
const LOT_PAD_PX = { x: 30, y: 60 };
const FLY_MS = 7500;
/** Longest the camera waits for the tiles along its path before it sets off anyway. */
const WARM_MS = 900;
/** Degrees of longitude per second while idling. */
const SPIN_DEG_PER_S = 5;

export type MapTarget = { lat: number; lng: number; /** The lot's outline as [lng, lat] corners. */ lot?: [number, number][] | null };

/** Slow away from the globe, slow onto the roof. */
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const EARTH_M = 40_075_016.686;

/** The zoom that keeps the whole lot inside the card with the house in the middle. */
function zoomForLot(el: HTMLElement, t: MapTarget): number | null {
  if (!t.lot || t.lot.length < 3) return null;
  const cos = Math.cos((t.lat * Math.PI) / 180);
  let halfW = 0;
  let halfH = 0;
  for (const [lng, lat] of t.lot) {
    halfW = Math.max(halfW, (Math.abs(lng - t.lng) * EARTH_M * cos) / 360);
    halfH = Math.max(halfH, (Math.abs(lat - t.lat) * EARTH_M) / 360);
  }
  if (!(halfW > 0) || !(halfH > 0)) return null;
  const fit = (halfPx: number, pad: number, halfM: number) => Math.log2((EARTH_M * cos * Math.max(40, halfPx - pad)) / (512 * halfM));
  const z = Math.min(fit(el.clientWidth / 2, LOT_PAD_PX.x, halfW), fit(el.clientHeight / 2, LOT_PAD_PX.y, halfH));
  return Math.min(LOT_ZOOM.max, Math.max(LOT_ZOOM.min, z));
}

/**
 * Ask for the tiles the camera will pass on its way down (a 3 by 3 block at every level) so they are
 * in the browser's cache before the flight starts; otherwise the picture pops in as blurry squares.
 */
function warmTiles(t: MapTarget, zoom: number, county: boolean): Promise<void> {
  const urls: string[] = [];
  const top = Math.min(21, Math.ceil(zoom) + 1);
  const block = (template: string, z: number) => {
    const n = 2 ** z;
    const rad = (t.lat * Math.PI) / 180;
    const x = Math.floor(((t.lng + 180) / 360) * n);
    const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ty = y + dy;
        if (ty < 0 || ty >= n) continue;
        urls.push(template.replace("{z}", String(z)).replace("{y}", String(ty)).replace("{x}", String((x + dx + n) % n)));
      }
    }
  };
  for (let z = 3; z <= Math.min(19, top); z++) block(SAT_TILES, z);
  if (county) for (let z = 15; z <= top; z++) block(COUNTY_TILES, z);
  const all = Promise.allSettled(urls.map((u) => fetch(u, { mode: "cors" }).then((r) => r.blob())));
  return Promise.race([all.then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, WARM_MS))]);
}

const EMPTY_LOT = { type: "FeatureCollection" as const, features: [] };
const LOT_LAYERS = ["lot-fill", "lot-casing", "lot-line"] as const;
const LOT_OPACITY: Record<(typeof LOT_LAYERS)[number], [string, number]> = {
  "lot-fill": ["fill-opacity", 0.1],
  "lot-casing": ["line-opacity", 0.55],
  "lot-line": ["line-opacity", 1],
};

type Props = {
  /** Null = idle globe. Set it and the camera flies there. */
  target: MapTarget | null;
  /** Called once the camera has settled on the target (or right away when there's no animation). */
  onArrive: () => void;
  className?: string;
};

const prefersReducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Zoom at which the whole globe fits the container with a little space around it. */
function globeZoom(el: HTMLElement): number {
  const side = Math.min(el.clientWidth, el.clientHeight) || 320;
  return Math.log2((side * 0.8 * Math.PI) / 512);
}

export function PropertyMap({ target, onArrive, className }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const spinRef = useRef<number | null>(null);
  const onArriveRef = useRef(onArrive);
  onArriveRef.current = onArrive;
  const targetRef = useRef(target);
  targetRef.current = target;

  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Build the globe once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let map: MapLibreMap | null = null;

    const stopSpin = () => {
      if (spinRef.current !== null) cancelAnimationFrame(spinRef.current);
      spinRef.current = null;
    };

    void import("maplibre-gl")
      .then(({ default: maplibregl }) => {
        if (disposed) return;
        map = new maplibregl.Map({
          container,
          style: {
            version: 8,
            projection: { type: "globe" },
            sources: {
              sat: { type: "raster", tiles: [SAT_TILES], tileSize: 256, maxzoom: 19, attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics" },
              county: { type: "raster", tiles: [COUNTY_TILES], tileSize: 256, minzoom: 10, maxzoom: 21, bounds: COUNTY_BOUNDS },
              lot: { type: "geojson", data: EMPTY_LOT },
            },
            layers: [
              { id: "space", type: "background", paint: { "background-color": "#07130d" } },
              { id: "sat", type: "raster", source: "sat", paint: { "raster-fade-duration": 350 } },
              // Fades in over the last stretch of the flight, so the sharper photo arrives without a pop.
              {
                id: "county",
                type: "raster",
                source: "county",
                minzoom: 15,
                paint: { "raster-fade-duration": 350, "raster-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 16.5, 1] },
              },
              { id: "lot-fill", type: "fill", source: "lot", paint: { "fill-color": "#ffffff", "fill-opacity": 0, "fill-opacity-transition": { duration: 700, delay: 0 } } },
              {
                id: "lot-casing",
                type: "line",
                source: "lot",
                layout: { "line-join": "round", "line-cap": "round" },
                paint: { "line-color": "#04110b", "line-width": 7, "line-blur": 2, "line-opacity": 0, "line-opacity-transition": { duration: 700, delay: 0 } },
              },
              {
                id: "lot-line",
                type: "line",
                source: "lot",
                layout: { "line-join": "round", "line-cap": "round" },
                paint: { "line-color": "#ffffff", "line-width": 3, "line-opacity": 0, "line-opacity-transition": { duration: 700, delay: 0 } },
              },
            ],
            sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 4, 1, 6, 0] },
          },
          center: [START.lng, START.lat],
          zoom: globeZoom(container),
          interactive: false,
          attributionControl: false,
          fadeDuration: 0,
        });
        mapRef.current = map;
        map.on("error", (e) => console.warn("[instant-quote] map:", e.error?.message ?? e));
        map.once("load", () => {
          if (disposed || !map) return;
          setReady(true);
          if (targetRef.current || prefersReducedMotion()) return;
          // Idle: turn slowly until we have somewhere to go. Stops when the tab is hidden.
          let last = performance.now();
          const tick = (now: number) => {
            if (!map || targetRef.current) return;
            const dt = Math.min(100, now - last);
            last = now;
            if (!document.hidden) {
              const c = map.getCenter();
              map.setCenter([c.lng - (SPIN_DEG_PER_S * dt) / 1000, c.lat]);
            }
            spinRef.current = requestAnimationFrame(tick);
          };
          spinRef.current = requestAnimationFrame(tick);
        });
      })
      .catch((e) => {
        console.warn("[instant-quote] map unavailable:", e instanceof Error ? e.message : e);
        if (!disposed) setFailed(true);
      });

    // Keep the idle globe fitted when the card resizes (rotating a phone, the layout settling).
    const ro = new ResizeObserver(() => {
      if (!map) return;
      map.resize();
      if (!targetRef.current) map.setZoom(globeZoom(container));
    });
    ro.observe(container);

    return () => {
      disposed = true;
      stopSpin();
      ro.disconnect();
      markerRef.current?.remove();
      markerRef.current = null;
      map?.remove();
      mapRef.current = null;
    };
  }, []);

  // Fly to the target when it appears or changes; back out to the globe when it's cleared.
  useEffect(() => {
    const map = mapRef.current;
    if (failed) {
      if (target) onArriveRef.current();
      return;
    }
    if (!map || !ready) return;
    if (spinRef.current !== null) cancelAnimationFrame(spinRef.current);
    spinRef.current = null;
    markerRef.current?.remove();
    markerRef.current = null;

    const lotSource = map.getSource("lot") as GeoJSONSource | undefined;
    const showLot = (on: boolean) => {
      for (const id of LOT_LAYERS) map.setPaintProperty(id, LOT_OPACITY[id][0], on ? LOT_OPACITY[id][1] : 0);
    };
    showLot(false);

    if (!target) {
      lotSource?.setData(EMPTY_LOT);
      map.jumpTo({ center: [START.lng, START.lat], zoom: globeZoom(map.getContainer()) });
      return;
    }

    let cancelled = false;
    const center: [number, number] = [target.lng, target.lat];
    const county = inCounty(target.lat, target.lng);
    const lotZoom = zoomForLot(map.getContainer(), target);
    const zoom = lotZoom ?? (county ? COUNTY_HOUSE_ZOOM : HOUSE_ZOOM);
    const ring = lotZoom !== null && target.lot ? target.lot : null;
    lotSource?.setData(
      ring ? { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[...ring, ring[0]]] } } : EMPTY_LOT,
    );

    const arrive = () => {
      if (cancelled) return;
      if (ring) {
        showLot(true);
      } else {
        // No lot outline for this address: a pin on the roof instead.
        void import("maplibre-gl").then(({ default: maplibregl }) => {
          if (cancelled || !mapRef.current) return;
          const pin = document.createElement("div");
          pin.className = "iq-pin";
          markerRef.current = new maplibregl.Marker({ element: pin }).setLngLat(center).addTo(mapRef.current);
        });
      }
      onArriveRef.current();
    };

    if (prefersReducedMotion()) {
      map.jumpTo({ center, zoom });
      arrive();
    } else {
      // Give the tiles along the way a head start, then make one unbroken move.
      void warmTiles(target, zoom, county).then(() => {
        if (cancelled) return;
        map.once("moveend", arrive);
        map.flyTo({ center, zoom, duration: FLY_MS, curve: 1.3, easing: easeInOutCubic, essential: true });
      });
    }
    return () => {
      cancelled = true;
      map.off("moveend", arrive);
      // Still our map (not torn down by the unmount cleanup above): halt a flight that is under way.
      if (mapRef.current === map) map.stop();
    };
  }, [target, ready, failed]);

  return (
    <div className={cn("relative overflow-hidden bg-[#07130d]", className)} aria-hidden="true">
      {/* Inline, not a class: MapLibre's stylesheet sets `.maplibregl-map { position: relative }`, and in the
          production CSS order that beats Tailwind's `absolute`, collapsing the map to zero height. */}
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />
      {/* Esri's imagery terms ask for a credit; plain small text instead of MapLibre's info button. */}
      <p className="absolute bottom-1 right-2 z-10 text-[10px] leading-none text-white/55">
        Imagery &copy; Esri{target && inCounty(target.lat, target.lng) ? ", Cuyahoga County" : ""}
      </p>
      {failed && target && (
        // eslint-disable-next-line @next/next/no-img-element -- one still from the imagery server, sized by the card
        <img
          src={tileUrlAt(ESRI_IMAGERY_URL, target.lat, target.lng, 18)}
          alt=""
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </div>
  );
}
