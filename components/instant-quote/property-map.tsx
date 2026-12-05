"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import { ESRI_IMAGERY_URL, tileUrlAt } from "@/lib/instant-quote/frame";
import { cn } from "@/lib/utils";

/**
 * The instant quote's picture: a slowly turning satellite globe that flies down to the visitor's roof
 * once we know where it is. MapLibre draws it (globe projection, no key) over Esri World Imagery, the
 * same tiles the owner console's satellite maps use. Decorative for assistive tech: the panel beside
 * it says everything in text. If WebGL isn't available it falls back to one still photo of the lot.
 */

const SAT_TILES =
  process.env.NEXT_PUBLIC_SATELLITE_TILE_URL || "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

/** Where the globe faces while it waits: North America, tipped so Ohio rides near the middle. */
const START = { lng: -81.84, lat: 28 };
/** Close enough to fill the card with the house and its driveway, not so close the photo goes soft. */
const HOUSE_ZOOM = 18.1;
const FLY_MS = 6500;
/** Degrees of longitude per second while idling. */
const SPIN_DEG_PER_S = 5;

export type MapTarget = { lat: number; lng: number };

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
            },
            layers: [
              { id: "space", type: "background", paint: { "background-color": "#07130d" } },
              { id: "sat", type: "raster", source: "sat", paint: { "raster-fade-duration": 200 } },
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

    if (!target) {
      map.jumpTo({ center: [START.lng, START.lat], zoom: globeZoom(map.getContainer()) });
      return;
    }

    let cancelled = false;
    const center: [number, number] = [target.lng, target.lat];
    const arrive = () => {
      if (cancelled) return;
      void import("maplibre-gl").then(({ default: maplibregl }) => {
        if (cancelled || !mapRef.current) return;
        const pin = document.createElement("div");
        pin.className = "iq-pin";
        markerRef.current = new maplibregl.Marker({ element: pin }).setLngLat(center).addTo(mapRef.current);
      });
      onArriveRef.current();
    };

    if (prefersReducedMotion()) {
      map.jumpTo({ center, zoom: HOUSE_ZOOM });
      arrive();
    } else {
      map.once("moveend", arrive);
      map.flyTo({ center, zoom: HOUSE_ZOOM, duration: FLY_MS, curve: 1.5, essential: true });
    }
    return () => {
      cancelled = true;
      map.off("moveend", arrive);
    };
  }, [target, ready, failed]);

  return (
    <div className={cn("relative overflow-hidden bg-[#07130d]", className)} aria-hidden="true">
      {/* Inline, not a class: MapLibre's stylesheet sets `.maplibregl-map { position: relative }`, and in the
          production CSS order that beats Tailwind's `absolute`, collapsing the map to zero height. */}
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />
      {/* Esri's imagery terms ask for a credit; plain small text instead of MapLibre's info button. */}
      <p className="absolute bottom-1 right-2 z-10 text-[10px] leading-none text-white/55">Imagery &copy; Esri</p>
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
