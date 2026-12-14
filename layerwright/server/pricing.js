// The quoting engine. Turns a measured model plus print settings into a price,
// and prices whole carts. The browser never supplies a price; it only sends
// choices, and everything is recomputed here.
import {
  MATERIALS, LAYER_HEIGHTS, INFILL_LEVELS, INFILL_PATTERNS, WALL_COUNTS, SUPPORTS,
  FINISHES, LEAD_TIMES, PRICING, SHIPPING, BUILD_VOLUME,
} from "./config.js";

const byId = (list, id, what) => {
  const hit = list.find((x) => x.id === id);
  if (!hit) throw new Error(`Unknown ${what}`);
  return hit;
};

export function normalizeSettings(s = {}) {
  const material = byId(MATERIALS, s.material || "pla", "material");
  const color = material.colors.includes(s.color) ? s.color : material.colors[0];
  const infill = INFILL_LEVELS.includes(+s.infill) ? +s.infill : 20;
  const walls = WALL_COUNTS.includes(+s.walls) ? +s.walls : 3;
  return {
    material: material.id,
    color,
    layerHeight: byId(LAYER_HEIGHTS, s.layerHeight || "0.20", "layer height").id,
    infill,
    pattern: byId(INFILL_PATTERNS, s.pattern || "gyroid", "infill pattern").id,
    walls,
    supports: byId(SUPPORTS, s.supports || "none", "support option").id,
    finish: byId(FINISHES, s.finish || "as-printed", "finish").id,
    leadTime: byId(LEAD_TIMES, s.leadTime || "standard", "lead time").id,
  };
}

export function normalizeQty(q) {
  const n = Math.floor(Number(q));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, 500);
}

export function fitsBuildVolume(size) {
  const part = [...size].sort((a, b) => a - b);
  const bed = [BUILD_VOLUME.x, BUILD_VOLUME.y, BUILD_VOLUME.z].sort((a, b) => a - b);
  return part.every((d, i) => d <= bed[i]);
}

// metrics: { volumeCm3, areaCm2, size } from stl.measure
export function quotePrint(metrics, rawSettings, rawQty = 1) {
  const s = normalizeSettings(rawSettings);
  const qty = normalizeQty(rawQty);
  const material = byId(MATERIALS, s.material, "material");
  const layer = byId(LAYER_HEIGHTS, s.layerHeight, "layer height");
  const pattern = byId(INFILL_PATTERNS, s.pattern, "infill pattern");
  const supports = byId(SUPPORTS, s.supports, "support option");
  const finish = byId(FINISHES, s.finish, "finish");
  const lead = byId(LEAD_TIMES, s.leadTime, "lead time");

  // Plastic actually laid down: a solid shell of N walls, then sparse infill.
  const shell = Math.min(metrics.volumeCm3, (metrics.areaCm2 * s.walls * PRICING.lineWidthMm) / 10);
  const core = (metrics.volumeCm3 - shell) * (s.infill / 100);
  const usedCm3 = (shell + core) * (1 + supports.extra);
  const grams = usedCm3 * material.density;
  const hours = (usedCm3 / (PRICING.baseFlowCm3PerHour * material.flow * layer.speed)) * pattern.time + 0.15;

  const materialCents = grams * material.ratePerGram;
  const machineCents = hours * PRICING.machineCentsPerHour;
  let unit = (materialCents + machineCents + finish.cents) * lead.factor;
  const brk = PRICING.volumeBreaks.find((b) => qty >= b.qty);
  if (brk) unit *= 1 - brk.off;
  const unitCents = Math.round(unit);
  const rawLine = unitCents * qty + PRICING.setupCents;
  const lineCents = Math.max(PRICING.minLineCents, rawLine);

  return {
    settings: s,
    qty,
    unitCents,
    setupCents: PRICING.setupCents,
    lineCents,
    minimumApplied: rawLine < PRICING.minLineCents,
    discount: brk ? brk.off : 0,
    grams: Math.round(grams * 10) / 10,
    hours: Math.round(hours * 10) / 10,
    leadDays: lead.days,
    breakdown: {
      materialCents: Math.round(materialCents),
      machineCents: Math.round(machineCents),
      finishCents: finish.cents,
      rushFactor: lead.factor,
    },
  };
}

// A catalog part ordered as a physical print: fixed base price by material.
export function priceCatalogPrint(product, rawSettings, rawQty) {
  const material = byId(MATERIALS, rawSettings?.material || "pla", "material");
  const color = material.colors.includes(rawSettings?.color) ? rawSettings.color : material.colors[0];
  const qty = normalizeQty(rawQty);
  const unitCents = Math.round((product.print_price_cents * material.catalogFactor) / 5) * 5;
  return { settings: { material: material.id, color }, qty, unitCents, lineCents: unitCents * qty };
}

export function shippingFor(methodId, subtotalCents, hasPhysical) {
  if (!hasPhysical) return { id: "digital", name: "Digital delivery", cents: 0 };
  const m = byId(SHIPPING.methods, methodId || "standard", "shipping method");
  const free = m.id === "standard" && subtotalCents >= SHIPPING.freeStandardOverCents;
  return { id: m.id, name: m.name, eta: m.eta, cents: free ? 0 : m.cents };
}
