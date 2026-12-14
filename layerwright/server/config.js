// Shop configuration: everything a customer can choose, and what it costs.
// All money is integer cents. Edit the numbers here to re-price the shop.
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const PATHS = {
  root,
  public: path.join(root, "public"),
  data: process.env.DATA_DIR || path.join(root, "data"),
};
PATHS.db = path.join(PATHS.data, "layerwright.db");
PATHS.files = path.join(PATHS.data, "files");

export const BRAND = {
  name: "Layerwright",
  tagline: "Parts, built a layer at a time.",
  orderPrefix: "LW",
};

// Largest part the machines can build, in millimetres.
export const BUILD_VOLUME = { x: 256, y: 256, z: 256 };

// ratePerGram: what the filament costs us to sell, in cents per gram.
// flow: relative print speed (1 = PLA). catalogFactor: multiplier applied to a
// catalog part's base print price when it is ordered in this material.
export const MATERIALS = [
  { id: "pla", name: "PLA", blurb: "Stiff, crisp detail, the everyday default.", density: 1.24, ratePerGram: 6, flow: 1.0, catalogFactor: 1.0, maxTemp: 55, strength: 3, flex: 1, colors: ["Graphite", "Signal Orange", "Bone White", "Slate Blue", "Forest", "Clear"] },
  { id: "pla-matte", name: "PLA Matte", blurb: "Hides layer lines. Best looking on a desk.", density: 1.3, ratePerGram: 7, flow: 0.95, catalogFactor: 1.1, maxTemp: 55, strength: 3, flex: 1, colors: ["Charcoal", "Sand", "Terracotta", "Sage"] },
  { id: "petg", name: "PETG", blurb: "Tough and water-safe. Good for brackets and outdoors.", density: 1.27, ratePerGram: 7, flow: 0.8, catalogFactor: 1.15, maxTemp: 75, strength: 4, flex: 2, colors: ["Black", "Clear", "Signal Orange", "Blue"] },
  { id: "asa", name: "ASA", blurb: "UV and weather resistant. Lives outside.", density: 1.07, ratePerGram: 9, flow: 0.75, catalogFactor: 1.3, maxTemp: 95, strength: 4, flex: 2, colors: ["Black", "Light Grey", "White"] },
  { id: "abs", name: "ABS", blurb: "Heat tolerant, sands and vapour-smooths well.", density: 1.04, ratePerGram: 8, flow: 0.75, catalogFactor: 1.25, maxTemp: 95, strength: 4, flex: 2, colors: ["Black", "White", "Red"] },
  { id: "tpu", name: "TPU 95A", blurb: "Rubber-like. Gaskets, grips, bumpers.", density: 1.21, ratePerGram: 11, flow: 0.4, catalogFactor: 1.45, maxTemp: 70, strength: 2, flex: 5, colors: ["Black", "Clear", "Orange"] },
  { id: "pa-cf", name: "Nylon CF", blurb: "Carbon-fibre nylon. Stiff, light, shop-floor grade.", density: 1.1, ratePerGram: 22, flow: 0.6, catalogFactor: 2.2, maxTemp: 150, strength: 5, flex: 2, colors: ["Carbon Black"] },
];

// speed: volume flow multiplier. Finer layers take longer.
export const LAYER_HEIGHTS = [
  { id: "0.12", name: "0.12 mm", label: "Fine", speed: 0.6 },
  { id: "0.20", name: "0.20 mm", label: "Standard", speed: 1.0 },
  { id: "0.28", name: "0.28 mm", label: "Draft", speed: 1.35 },
];

export const INFILL_LEVELS = [10, 15, 20, 30, 40, 60, 80, 100];

export const INFILL_PATTERNS = [
  { id: "gyroid", name: "Gyroid", blurb: "Even strength in every direction.", time: 1.05 },
  { id: "grid", name: "Grid", blurb: "Fast, general purpose.", time: 1.0 },
  { id: "cubic", name: "Cubic", blurb: "Strong in 3D, good for load.", time: 1.03 },
  { id: "honeycomb", name: "Honeycomb", blurb: "High stiffness to weight.", time: 1.12 },
];

export const WALL_COUNTS = [2, 3, 4, 6];

export const SUPPORTS = [
  { id: "none", name: "None", blurb: "Part prints clean without them.", extra: 0 },
  { id: "auto", name: "Auto", blurb: "We add and remove them where needed.", extra: 0.12 },
];

export const FINISHES = [
  { id: "as-printed", name: "As printed", cents: 0 },
  { id: "deburred", name: "Supports removed + deburred", cents: 300 },
  { id: "sanded", name: "Sanded smooth", cents: 900 },
];

export const LEAD_TIMES = [
  { id: "standard", name: "Standard", days: 5, factor: 1.0 },
  { id: "rush", name: "Rush", days: 2, factor: 1.35 },
];

export const PRICING = {
  setupCents: 350, // per line: slicing, plate prep, QC
  machineCentsPerHour: 300,
  baseFlowCm3PerHour: 14, // PLA at 0.20 mm
  lineWidthMm: 0.45,
  minLineCents: 800,
  volumeBreaks: [
    { qty: 25, off: 0.15 },
    { qty: 10, off: 0.1 },
    { qty: 5, off: 0.05 },
  ],
};

export const SHIPPING = {
  methods: [
    { id: "standard", name: "Standard", eta: "3–5 business days", cents: 695 },
    { id: "express", name: "Express", eta: "1–2 business days", cents: 1495 },
    { id: "pickup", name: "Local pickup", eta: "Ready when QC passes", cents: 0 },
  ],
  freeStandardOverCents: 7500,
};

export const CARRIERS = {
  usps: { name: "USPS", url: "https://tools.usps.com/go/TrackConfirmAction?tLabels=" },
  ups: { name: "UPS", url: "https://www.ups.com/track?tracknum=" },
  fedex: { name: "FedEx", url: "https://www.fedex.com/fedextrack/?trknbr=" },
  dhl: { name: "DHL", url: "https://www.dhl.com/us-en/home/tracking.html?tracking-id=" },
  other: { name: "Other", url: "" },
};

// Order pipeline, in shop-floor order.
export const ORDER_STATUSES = ["received", "queued", "printing", "finishing", "qc", "shipped", "delivered"];
export const ORDER_STATUS_LABELS = {
  received: "Received",
  queued: "In queue",
  printing: "Printing",
  finishing: "Finishing",
  qc: "Quality check",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const REQUEST_STATUSES = ["new", "reviewing", "quoted", "accepted", "in_progress", "delivered", "declined"];

export const UPLOADS = {
  maxBytes: 60 * 1024 * 1024,
  modelExt: ["stl", "3mf", "obj", "step", "stp"],
  imageExt: ["png", "jpg", "jpeg", "webp"],
  docExt: ["pdf"],
};

export function publicConfig() {
  return {
    brand: BRAND,
    buildVolume: BUILD_VOLUME,
    materials: MATERIALS.map(({ ratePerGram, flow, ...m }) => m),
    layerHeights: LAYER_HEIGHTS,
    infillLevels: INFILL_LEVELS,
    infillPatterns: INFILL_PATTERNS,
    wallCounts: WALL_COUNTS,
    supports: SUPPORTS,
    finishes: FINISHES,
    leadTimes: LEAD_TIMES,
    shipping: SHIPPING,
    carriers: Object.fromEntries(Object.entries(CARRIERS).map(([k, v]) => [k, v.name])),
    statuses: ORDER_STATUSES,
    statusLabels: ORDER_STATUS_LABELS,
    uploads: UPLOADS,
  };
}
