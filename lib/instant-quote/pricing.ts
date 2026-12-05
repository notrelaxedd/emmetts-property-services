/**
 * Instant quote pricing: what the website shows a visitor right after their property is measured.
 * Pure TypeScript (no I/O, no next/*), so the public flow, the admin page and tests share it.
 *
 *   price = max(minimum, round(rate × measured amount))
 *
 * Each service is priced off ONE measured number (its `basis`). The owner edits every rate, minimum
 * and basis on /admin/website. A service with no rate (or switched off) is still offered on the form:
 * it comes back without a number and the owner prices it by hand.
 */

/** What a rate multiplies. `flat` ignores the measurements and always charges the minimum. */
export const INSTANT_BASES = ["driveway_sqft", "paved_sqft", "lawn_sqft", "beds_sqft", "roof_sqft", "bush_count", "flat"] as const;
export type InstantBasis = (typeof INSTANT_BASES)[number];

export const BASIS_LABELS: Record<InstantBasis, string> = {
  driveway_sqft: "Driveway (sq ft)",
  paved_sqft: "Driveway + walks (sq ft)",
  lawn_sqft: "Lawn (sq ft)",
  beds_sqft: "Beds (sq ft)",
  roof_sqft: "Roof footprint (sq ft)",
  bush_count: "Bushes (each)",
  flat: "Flat price",
};

/** What was measured off the satellite photo. All areas in square feet. */
export type PropertyMeasurements = {
  driveway_sqft: number;
  walkway_sqft: number;
  lawn_sqft: number;
  beds_sqft: number;
  roof_sqft: number;
  bush_count: number;
  /** 0–1: how sure the measurement is (tree cover, shadows and blurry imagery lower it). */
  confidence: number;
};

export type InstantRate = {
  enabled: boolean;
  basis: InstantBasis;
  /** Dollars per unit of the basis. */
  rate: number;
  /** The price never goes below this. */
  min: number;
  /** Shown after the price: "per push", "per mow". Blank for one-time work. */
  per: string;
};

export type InstantRates = Record<string, InstantRate>;

/**
 * Starting numbers until the owner sets their own on /admin/website. Pressure washing is the owner's
 * 35 cents a square foot of driveway; snow removal and weekly mowing never go under $50.
 */
export const DEFAULT_INSTANT_RATES: InstantRates = {
  "snow-removal": { enabled: true, basis: "paved_sqft", rate: 0.05, min: 50, per: "per push" },
  "pressure-washing": { enabled: true, basis: "driveway_sqft", rate: 0.35, min: 100, per: "" },
  "lawn-mowing": { enabled: true, basis: "lawn_sqft", rate: 0.008, min: 50, per: "per mow" },
  aeration: { enabled: true, basis: "lawn_sqft", rate: 0.018, min: 90, per: "" },
  overseeding: { enabled: true, basis: "lawn_sqft", rate: 0.03, min: 120, per: "" },
  edging: { enabled: true, basis: "lawn_sqft", rate: 0.005, min: 30, per: "" },
  mulching: { enabled: true, basis: "beds_sqft", rate: 1.25, min: 150, per: "" },
  "bed-cleanout": { enabled: true, basis: "beds_sqft", rate: 0.6, min: 100, per: "" },
  "bush-trimming": { enabled: true, basis: "bush_count", rate: 15, min: 75, per: "" },
  "fall-cleanup": { enabled: true, basis: "lawn_sqft", rate: 0.04, min: 150, per: "" },
  "leaf-removal": { enabled: true, basis: "lawn_sqft", rate: 0.03, min: 120, per: "" },
  "gutter-cleaning": { enabled: true, basis: "roof_sqft", rate: 0.08, min: 120, per: "" },
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nonNeg = (v: unknown, fallback: number) => (finite(v) && v >= 0 ? v : fallback);

/** Stored rates (any shape, possibly partial or junk) merged over the defaults, one clean entry per slug. */
export function mergeRates(stored: unknown): InstantRates {
  const out: InstantRates = {};
  for (const [slug, d] of Object.entries(DEFAULT_INSTANT_RATES)) out[slug] = { ...d };
  if (!stored || typeof stored !== "object") return out;
  for (const [slug, raw] of Object.entries(stored as Record<string, unknown>)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Partial<InstantRate>;
    const base = out[slug] ?? { enabled: true, basis: "flat" as InstantBasis, rate: 0, min: 0, per: "" };
    out[slug] = {
      enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
      basis: (INSTANT_BASES as readonly string[]).includes(r.basis as string) ? (r.basis as InstantBasis) : base.basis,
      rate: nonNeg(r.rate, base.rate),
      min: nonNeg(r.min, base.min),
      per: typeof r.per === "string" ? r.per.trim().slice(0, 24) : base.per,
    };
  }
  return out;
}

/** The measured amount a basis reads. */
export function basisAmount(basis: InstantBasis, m: PropertyMeasurements): number {
  switch (basis) {
    case "driveway_sqft":
      return m.driveway_sqft;
    case "paved_sqft":
      return m.driveway_sqft + m.walkway_sqft;
    case "lawn_sqft":
      return m.lawn_sqft;
    case "beds_sqft":
      return m.beds_sqft;
    case "roof_sqft":
      return m.roof_sqft;
    case "bush_count":
      return m.bush_count;
    case "flat":
      return 0;
  }
}

export type InstantLine = {
  slug: string;
  name: string;
  /** Whole dollars; null = no instant price, the owner prices it. */
  price: number | null;
  per: string;
  /** "820 sq ft of driveway": what the price was worked from. Blank for flat or unpriced lines. */
  basis_note: string;
};

const BASIS_NOUN: Record<InstantBasis, (n: number) => string> = {
  driveway_sqft: (n) => `${fmt(n)} sq ft of driveway`,
  paved_sqft: (n) => `${fmt(n)} sq ft of driveway and walks`,
  lawn_sqft: (n) => `${fmt(n)} sq ft of lawn`,
  beds_sqft: (n) => `${fmt(n)} sq ft of beds`,
  roof_sqft: (n) => `${fmt(n)} sq ft of roof`,
  bush_count: (n) => `${fmt(n)} ${n === 1 ? "bush" : "bushes"}`,
  flat: () => "",
};

/**
 * Every price a visitor sees is a clean number: one that ends in 9 ($49, $129) is left alone, anything
 * else goes to the nearest $5 ($58 becomes $60, $132 becomes $130, $294 becomes $295).
 */
export function cleanPrice(n: number): number {
  const whole = Math.round(n);
  if (whole % 10 === 9) return whole;
  return Math.round(whole / 5) * 5;
}

/** Rate times what was measured, never under the minimum, as a clean number. */
export function priceFor(rate: number, min: number, amount: number): number {
  const price = cleanPrice(rate * amount);
  if (price >= min) return price;
  // The minimum itself may not be clean (say $42): go up to the next clean number, never under it.
  const floor = Math.ceil(min);
  return floor % 10 === 9 ? floor : Math.ceil(floor / 5) * 5;
}

function fmt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** One service's line. No measurements, no rate or a rate that's switched off → `price: null`. */
export function priceLine(
  service: { slug: string; name: string },
  m: PropertyMeasurements | null,
  rates: InstantRates,
): InstantLine {
  const r = rates[service.slug];
  const unpriced: InstantLine = { slug: service.slug, name: service.name, price: null, per: "", basis_note: "" };
  if (!r || !r.enabled) return unpriced;
  if (r.basis === "flat") {
    return r.min > 0 ? { ...unpriced, price: priceFor(0, r.min, 0), per: r.per } : unpriced;
  }
  if (!m) return unpriced;
  const amount = basisAmount(r.basis, m);
  if (!finite(amount) || amount <= 0) {
    // Nothing of that kind was seen (no beds, no bushes): don't quote a minimum for work that isn't there.
    return unpriced;
  }
  const price = priceFor(r.rate, r.min, amount);
  if (!(price > 0)) return unpriced;
  return { slug: service.slug, name: service.name, price, per: r.per, basis_note: BASIS_NOUN[r.basis](amount) };
}

export function priceLines(
  services: ReadonlyArray<{ slug: string; name: string }>,
  m: PropertyMeasurements | null,
  rates: InstantRates,
): InstantLine[] {
  return services.map((s) => priceLine(s, m, rates));
}

/** How one price was worked out, kept with the quote so the owner can check it later even if rates change. */
export type LineMath = {
  slug: string;
  name: string;
  /** Null = no instant price was shown. */
  price: number | null;
  per: string;
  basis: InstantBasis | null;
  /** The measured amount the rate multiplied (sq ft, or bushes). */
  amount: number | null;
  rate: number | null;
  min: number | null;
  /** rate × amount before the minimum and rounding. */
  raw: number | null;
  /** Which rule set the price. */
  rule: "rate" | "minimum" | "flat" | "no_rate" | "off" | "not_measured" | "nothing_there";
};

/** The arithmetic behind priceLine, for the owner's breakdown. Always agrees with priceLine's price. */
export function explainLine(service: { slug: string; name: string }, m: PropertyMeasurements | null, rates: InstantRates): LineMath {
  const r = rates[service.slug];
  const line = priceLine(service, m, rates);
  const base: LineMath = { slug: service.slug, name: service.name, price: line.price, per: line.per, basis: r?.basis ?? null, amount: null, rate: r?.rate ?? null, min: r?.min ?? null, raw: null, rule: "no_rate" };
  if (!r) return base;
  if (!r.enabled) return { ...base, rule: "off" };
  if (r.basis === "flat") return { ...base, rate: null, rule: line.price === null ? "no_rate" : "flat" };
  if (!m) return { ...base, rule: "not_measured" };
  const amount = basisAmount(r.basis, m);
  if (line.price === null) return { ...base, amount, rule: "nothing_there" };
  const raw = Math.round(r.rate * amount * 100) / 100;
  return { ...base, amount, raw, rule: cleanPrice(raw) >= r.min ? "rate" : "minimum" };
}

/** "$45 per push", "$280", or "We'll price it" for the owner's notes and the quote card. */
export function formatLinePrice(line: Pick<InstantLine, "price" | "per">): string {
  if (line.price === null) return "We'll price it";
  return `$${line.price.toLocaleString("en-US")}${line.per ? ` ${line.per}` : ""}`;
}

/**
 * Keeps a model's numbers inside what a house lot can hold: no negatives, nothing bigger than the lot
 * (when the county gave its size) or than the photo itself, whole numbers.
 */
export function clampMeasurements(
  raw: PropertyMeasurements,
  limits: { lotSqft?: number | null; frameSqft: number },
): PropertyMeasurements {
  const cap = finite(limits.lotSqft) && limits.lotSqft > 0 ? Math.min(limits.lotSqft, limits.frameSqft) : limits.frameSqft;
  const area = (v: number) => Math.round(Math.min(cap, Math.max(0, finite(v) ? v : 0)));
  return {
    driveway_sqft: area(raw.driveway_sqft),
    walkway_sqft: area(raw.walkway_sqft),
    lawn_sqft: area(raw.lawn_sqft),
    beds_sqft: area(raw.beds_sqft),
    roof_sqft: area(raw.roof_sqft),
    bush_count: Math.round(Math.min(200, Math.max(0, finite(raw.bush_count) ? raw.bush_count : 0))),
    confidence: Math.min(1, Math.max(0, finite(raw.confidence) ? raw.confidence : 0)),
  };
}
