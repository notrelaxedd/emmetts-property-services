import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

/**
 * The winter street along the foot of the snow hero: snow coming down over a row of houses, two
 * people shovelling, and a plow truck that drives across and leaves a cleared road behind it.
 * All flat SVG and CSS (see "Snow page" in globals.css). Purely decorative, and it holds still for
 * anyone who has asked for reduced motion: the truck is parked mid-run with half the road cleared.
 */

/** Flakes laid out by arithmetic, not Math.random, so the server and the browser draw the same sky. */
const FLAKES = Array.from({ length: 44 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 2 + ((i * 7) % 4),
  duration: 9 + ((i * 5) % 9),
  delay: -((i * 13) % 17),
  drift: ((i * 29) % 60) - 30,
  opacity: 0.35 + ((i * 11) % 6) / 10,
  /** Where the flake hangs when motion is off. */
  rest: (i * 53) % 520,
}));

export function Snowfall({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}>
      {FLAKES.map((f, i) => (
        <span
          key={i}
          className="snow-flake"
          style={
            {
              left: `${f.left}%`,
              width: f.size,
              height: f.size,
              opacity: f.opacity,
              "--snow-drift": `${f.drift}px`,
              "--snow-rest": `${f.rest}px`,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** A pickup with a plow on the front, facing right. */
function PlowTruck({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 204 62" className={className} fill="none" focusable="false">
      {/* snow thrown off the blade */}
      <g className="plow-spray" fill="#fff">
        <circle cx="182" cy="24" r="2.5" />
        <circle cx="190" cy="16" r="1.8" />
        <circle cx="196" cy="28" r="2" />
        <circle cx="186" cy="8" r="1.5" />
      </g>
      {/* the pile riding in front of the blade */}
      <path d="M170 56c1-11 7-18 14-16 6 1.500 9 9 14 16z" fill="#fff" stroke="#4C778B" strokeOpacity=".45" strokeWidth="1" />
      {/* salt box, body, window */}
      <rect x="12" y="12" width="44" height="12" rx="2" fill="#1E4421" />
      <path d="M6 22h78V10a4 4 0 0 1 4-4h30a6 6 0 0 1 4.600 2.200L134 22h14a6 6 0 0 1 6 6v18H6z" fill="#0E2C1C" />
      <path d="M92 11h25l10 11H92z" fill="#BFD6E0" />
      <rect x="18" y="31" width="48" height="3" rx="1.5" fill="#FAFAF6" opacity=".55" />
      <rect x="146" y="30" width="6" height="5" rx="1" fill="#F4C95D" />
      {/* beacon */}
      <rect className="plow-beacon" x="100" y="0.500" width="9" height="5.500" rx="1.500" fill="#F4B63F" />
      {/* plow arm and blade */}
      <path d="M154 40h10" stroke="#0E2C1C" strokeWidth="4" strokeLinecap="round" />
      <path d="M170 14c-7 10-7 30 0 42" stroke="#BE4C23" strokeWidth="5" strokeLinecap="round" />
      {/* wheels */}
      {[34, 126].map((cx) => (
        <g key={cx} className="plow-wheel">
          <circle cx={cx} cy="48" r="11" fill="#0B0B0B" />
          <circle cx={cx} cy="48" r="4.500" fill="#BFC1C0" />
          <path d={`M${cx - 9} 48h18M${cx} 39v18`} stroke="#565A59" strokeWidth="1.500" />
        </g>
      ))}
    </svg>
  );
}

/** Someone shovelling: the arm and shovel swing, and a puff of snow flies off on the toss. */
function Shoveler({ className, jacket, flip }: { className?: string; jacket: string; flip?: boolean }) {
  return (
    <svg viewBox="0 0 64 66" className={className} fill="none" focusable="false" style={flip ? { transform: "scaleX(-1)" } : undefined}>
      <g className="shovel-puff" fill="#fff">
        <circle cx="52" cy="24" r="3" />
        <circle cx="58" cy="18" r="2" />
        <circle cx="48" cy="16" r="1.600" />
      </g>
      <g stroke="#FAFAF6" strokeLinecap="round" strokeWidth="4">
        <path d="M24 38 18 60M24 38l7 22" />
      </g>
      <path d="M24 15v23" stroke={jacket} strokeWidth="9" strokeLinecap="round" />
      <circle cx="24" cy="8" r="5.500" fill="#FAFAF6" />
      <path d="M18.200 7.500a5.800 5.800 0 0 1 11.600 0z" fill={jacket} />
      <g className="shovel-arm">
        <path d="M24 19 37 31" stroke={jacket} strokeWidth="4.500" strokeLinecap="round" />
        <path d="M31 22 46 50" stroke="#FAFAF6" strokeWidth="2.200" strokeLinecap="round" />
        <path d="M41.500 48.500l9 4.500-3 6.500-9-4.500z" fill="#BFD6E0" />
      </g>
    </svg>
  );
}

/** Houses and pines against the night, each with snow on top and a lit window or two. */
function Street({ className }: { className?: string }) {
  const pine = (x: number, s = 1) => (
    <g key={`p${x}`} transform={`translate(${x} ${150 - 78 * s}) scale(${s})`}>
      <path d="M20 0 36 30H28l12 24H30l12 24H-2l12-24H0l12-24H4z" fill="#17402A" />
      <path d="M20 0 28 15c-4-2-6 2-8 0s-5 2-8 0z" fill="#FAFAF6" />
      <path d="M10 30c4 3 6-1 10 1s7-2 10 1l-2-3H12z" fill="#FAFAF6" opacity=".9" />
    </g>
  );
  const house = (x: number, w: number, h: number, key: string) => {
    const top = 150 - h;
    const peak = top - w * 0.32;
    return (
      <g key={key}>
        <path d={`M${x} 150V${top}L${x + w / 2} ${peak}L${x + w} ${top}V150z`} fill="#1B4530" />
        {/* snow on the roof */}
        <path
          d={`M${x - 6} ${top + 3}L${x + w / 2} ${peak - 5}L${x + w + 6} ${top + 3}l-5 4L${x + w / 2} ${peak + 5}L${x - 1} ${top + 7}z`}
          fill="#FAFAF6"
        />
        <rect x={x + w * 0.16} y={top + h * 0.3} width={w * 0.2} height={h * 0.28} rx="1.500" fill="#F4C95D" />
        <rect x={x + w * 0.62} y={top + h * 0.3} width={w * 0.2} height={h * 0.28} rx="1.500" fill="#F4C95D" opacity=".55" />
        <rect x={x + w * 0.42} y={150 - h * 0.42} width={w * 0.15} height={h * 0.42} fill="#0E2C1C" />
      </g>
    );
  };
  return (
    <svg viewBox="0 0 1200 150" preserveAspectRatio="xMidYMax slice" className={className} focusable="false">
      {pine(40, 0.9)}
      {house(110, 120, 62, "h1")}
      {pine(250, 1.15)}
      {pine(300, 0.8)}
      {house(380, 150, 74, "h2")}
      {pine(560, 1)}
      {house(640, 110, 58, "h3")}
      {pine(770, 1.25)}
      {house(860, 140, 70, "h4")}
      {pine(1020, 0.85)}
      {pine(1060, 1.1)}
      {house(1130, 120, 60, "h5")}
    </svg>
  );
}

export function SnowScene({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("pointer-events-none absolute inset-x-0 bottom-0 h-48 select-none sm:h-56", className)}>
      {/* overflow-visible: on wide screens the street scales past its box, and the roof peaks must not be clipped. */}
      <Street className="absolute inset-x-0 bottom-[4.25rem] h-28 w-full overflow-visible sm:h-36" />

      {/* The snowy ground: the page's own cream, so the hero melts into the section below. */}
      <svg viewBox="0 0 1200 40" preserveAspectRatio="none" className="absolute inset-x-0 bottom-[4.5rem] h-6 w-full" focusable="false">
        <path d="M0 40V22c120-16 220-14 340-4s200 14 330 2 230-16 340-6 130 10 190 4v22z" fill="#FAFAF6" />
      </svg>
      <div className="absolute inset-x-0 bottom-0 h-[4.6rem] bg-cream" />

      <Shoveler jacket="#BE4C23" className="absolute bottom-[4.4rem] left-[9%] h-14 sm:h-16" />
      <Shoveler jacket="#4C778B" flip className="absolute bottom-[4.4rem] right-[14%] hidden h-14 min-[480px]:block sm:h-16" />

      {/* The road. It starts under snow; the strip the plow drags behind it is the cleared asphalt. */}
      <div className="absolute inset-x-0 bottom-3 h-7 overflow-visible">
        <div className="plow-run absolute inset-y-0 left-0">
          {/* Stops at the blade, so the pile in front of it still sits on snow. */}
          <div className="absolute inset-y-0 left-0 right-9 bg-[#2B3530]">
            <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[repeating-linear-gradient(90deg,#FAFAF6_0_18px,transparent_18px_44px)] opacity-50" />
          </div>
          <PlowTruck className="absolute -bottom-0.5 right-0 h-[3.6rem] w-auto sm:h-16" />
        </div>
      </div>
    </div>
  );
}
