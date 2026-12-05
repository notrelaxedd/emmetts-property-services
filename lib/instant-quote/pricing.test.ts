import { describe, expect, it } from "vitest";
import {
  DEFAULT_INSTANT_RATES,
  clampMeasurements,
  cleanPrice,
  explainLine,
  formatLinePrice,
  mergeRates,
  priceFor,
  priceLine,
  priceLines,
  type PropertyMeasurements,
} from "./pricing";

const m: PropertyMeasurements = {
  driveway_sqft: 800,
  walkway_sqft: 100,
  lawn_sqft: 6000,
  beds_sqft: 200,
  roof_sqft: 1500,
  bush_count: 8,
  confidence: 0.8,
};

describe("priceLine", () => {
  it("prices pressure washing at 35 cents a square foot of driveway", () => {
    const line = priceLine({ slug: "pressure-washing", name: "Pressure Washing" }, m, DEFAULT_INSTANT_RATES);
    expect(line.price).toBe(280);
    expect(line.basis_note).toBe("800 sq ft of driveway");
  });

  it("never goes under the minimum", () => {
    const small = { ...m, driveway_sqft: 100 };
    expect(priceLine({ slug: "pressure-washing", name: "PW" }, small, DEFAULT_INSTANT_RATES).price).toBe(100);
  });

  it("prices snow off the driveway plus walks, per push", () => {
    const line = priceLine({ slug: "snow-removal", name: "Snow Removal" }, m, DEFAULT_INSTANT_RATES);
    // 900 sq ft at 5 cents is $45, under the $50 minimum.
    expect(line.price).toBe(50);
    expect(line.per).toBe("per push");
    expect(formatLinePrice(line)).toBe("$50 per push");
    const big = priceLine({ slug: "snow-removal", name: "Snow Removal" }, { ...m, driveway_sqft: 2400 }, DEFAULT_INSTANT_RATES);
    expect(big.price).toBe(125);
  });

  it("never quotes snow removal or weekly mowing under $50", () => {
    const tiny = { ...m, driveway_sqft: 100, walkway_sqft: 20, lawn_sqft: 500 };
    expect(priceLine({ slug: "snow-removal", name: "Snow Removal" }, tiny, DEFAULT_INSTANT_RATES).price).toBe(50);
    expect(priceLine({ slug: "lawn-mowing", name: "Weekly Mowing" }, tiny, DEFAULT_INSTANT_RATES).price).toBe(50);
  });

  it("only shows clean prices: ending in 9, or a multiple of 5", () => {
    expect(cleanPrice(58)).toBe(60);
    expect(cleanPrice(132)).toBe(130);
    expect(cleanPrice(294)).toBe(295);
    expect(cleanPrice(129)).toBe(129);
    expect(cleanPrice(57.6)).toBe(60);
    // An unclean minimum goes up, never down.
    expect(priceFor(0.01, 42, 100)).toBe(45);
    expect(priceFor(0.01, 49, 100)).toBe(49);
    for (let sqft = 0; sqft <= 20_000; sqft += 137) {
      for (const slug of Object.keys(DEFAULT_INSTANT_RATES)) {
        const p = priceLine({ slug, name: slug }, { ...m, driveway_sqft: sqft, lawn_sqft: sqft, beds_sqft: sqft, roof_sqft: sqft, bush_count: sqft % 40 }, DEFAULT_INSTANT_RATES).price;
        if (p !== null) expect(p % 5 === 0 || p % 10 === 9).toBe(true);
      }
    }
  });

  it("gives no price for a service with no rate, a disabled rate, or nothing measured", () => {
    expect(priceLine({ slug: "junk-haul", name: "Junk" }, m, DEFAULT_INSTANT_RATES).price).toBeNull();
    const off = mergeRates({ "lawn-mowing": { enabled: false } });
    expect(priceLine({ slug: "lawn-mowing", name: "Mowing" }, m, off).price).toBeNull();
    expect(priceLine({ slug: "mulching", name: "Mulching" }, { ...m, beds_sqft: 0 }, DEFAULT_INSTANT_RATES).price).toBeNull();
    expect(priceLine({ slug: "lawn-mowing", name: "Mowing" }, null, DEFAULT_INSTANT_RATES).price).toBeNull();
    expect(formatLinePrice({ price: null, per: "" })).toBe("We'll price it");
  });

  it("charges a flat price without measurements", () => {
    const flat = mergeRates({ "snow-removal": { basis: "flat", min: 40 } });
    expect(priceLine({ slug: "snow-removal", name: "Snow" }, null, flat).price).toBe(40);
  });

  it("keeps the order of the services asked for", () => {
    const lines = priceLines(
      [
        { slug: "snow-removal", name: "Snow" },
        { slug: "bush-trimming", name: "Bushes" },
      ],
      m,
      DEFAULT_INSTANT_RATES,
    );
    expect(lines.map((l) => l.slug)).toEqual(["snow-removal", "bush-trimming"]);
    expect(lines[1].price).toBe(120);
  });
});

describe("explainLine", () => {
  it("shows the arithmetic behind a price, and always agrees with priceLine", () => {
    const pw = explainLine({ slug: "pressure-washing", name: "Pressure Washing" }, m, DEFAULT_INSTANT_RATES);
    expect(pw).toMatchObject({ basis: "driveway_sqft", amount: 800, rate: 0.35, raw: 280, price: 280, rule: "rate" });
    const snow = explainLine({ slug: "snow-removal", name: "Snow Removal" }, m, DEFAULT_INSTANT_RATES);
    expect(snow).toMatchObject({ amount: 900, raw: 45, min: 50, price: 50, rule: "minimum" });
    expect(explainLine({ slug: "junk-haul", name: "Junk" }, m, DEFAULT_INSTANT_RATES).rule).toBe("no_rate");
    expect(explainLine({ slug: "mulching", name: "Mulching" }, { ...m, beds_sqft: 0 }, DEFAULT_INSTANT_RATES)).toMatchObject({ price: null, rule: "nothing_there" });
    expect(explainLine({ slug: "lawn-mowing", name: "Mowing" }, null, DEFAULT_INSTANT_RATES).rule).toBe("not_measured");
    for (const slug of Object.keys(DEFAULT_INSTANT_RATES)) {
      expect(explainLine({ slug, name: slug }, m, DEFAULT_INSTANT_RATES).price).toBe(priceLine({ slug, name: slug }, m, DEFAULT_INSTANT_RATES).price);
    }
  });
});

describe("mergeRates", () => {
  it("keeps defaults for missing or junk fields", () => {
    const r = mergeRates({ "pressure-washing": { rate: 0.5, basis: "nonsense", min: -5 }, extra: 7 });
    expect(r["pressure-washing"]).toEqual({ enabled: true, basis: "driveway_sqft", rate: 0.5, min: 100, per: "" });
    expect(r["snow-removal"]).toEqual(DEFAULT_INSTANT_RATES["snow-removal"]);
    expect(r.extra).toBeUndefined();
  });

  it("accepts a rate for a service that has no default", () => {
    const r = mergeRates({ "junk-removal": { basis: "flat", rate: 0, min: 150, per: "", enabled: true } });
    expect(r["junk-removal"].min).toBe(150);
  });

  it("prices aeration and overseeding off the lawn by default", () => {
    expect(priceLine({ slug: "aeration", name: "Core Aeration" }, m, DEFAULT_INSTANT_RATES).price).toBe(110);
    expect(priceLine({ slug: "overseeding", name: "Overseeding" }, m, DEFAULT_INSTANT_RATES).price).toBe(180);
    expect(priceLine({ slug: "aeration", name: "Core Aeration" }, { ...m, lawn_sqft: 2000 }, DEFAULT_INSTANT_RATES).price).toBe(90);
  });
});

describe("clampMeasurements", () => {
  it("caps areas at the lot and the photo, and floors negatives", () => {
    const c = clampMeasurements({ ...m, lawn_sqft: 90_000, driveway_sqft: -4, bush_count: 3.6, confidence: 4 }, { lotSqft: 10_000, frameSqft: 87_000 });
    expect(c.lawn_sqft).toBe(10_000);
    expect(c.driveway_sqft).toBe(0);
    expect(c.bush_count).toBe(4);
    expect(c.confidence).toBe(1);
  });

  it("falls back to the photo size when the lot is unknown", () => {
    expect(clampMeasurements({ ...m, lawn_sqft: 90_000 }, { lotSqft: null, frameSqft: 87_000 }).lawn_sqft).toBe(87_000);
  });
});
