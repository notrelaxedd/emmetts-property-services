// Procedural part generator for the starter catalog. Every part is a closed
// profile in the (radius, height) plane swept around the Z axis, with an
// optional per-point radial modulation (gear teeth, knurls, lobes, twist).
// The result is always a watertight solid.

const TAU = Math.PI * 2;

// profile: [{ r, z, mod?: (theta, z) => factor }], a closed loop.
export function revolve(profile, { segments = 96, subdivide = 1, twist = 0 } = {}) {
  const pts = [];
  for (let j = 0; j < profile.length; j++) {
    const a = profile[j];
    const b = profile[(j + 1) % profile.length];
    for (let s = 0; s < subdivide; s++) {
      const t = s / subdivide;
      pts.push({ r: a.r + (b.r - a.r) * t, z: a.z + (b.z - a.z) * t, mod: t === 0 ? a.mod : a.mod && b.mod ? a.mod : null });
    }
  }
  const at = (i, j) => {
    const p = pts[j];
    const theta = (i % segments) / segments * TAU;
    const r = p.r * (p.mod ? p.mod(theta, p.z) : 1);
    const ang = theta + twist * p.z;
    return [r * Math.cos(ang), r * Math.sin(ang), p.z];
  };
  const tris = [];
  const push = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-12) return; // collapsed on the axis
    tris.push(...a, ...b, ...c);
  };
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < pts.length; j++) {
      const j2 = (j + 1) % pts.length;
      const p00 = at(i, j), p10 = at(i + 1, j), p11 = at(i + 1, j2), p01 = at(i, j2);
      push(p00, p10, p11);
      push(p00, p11, p01);
    }
  }
  const out = new Float32Array(tris);
  // Make sure normals face outward (positive enclosed volume).
  let vol = 0;
  for (let i = 0; i < out.length; i += 9) {
    vol += out[i] * (out[i + 4] * out[i + 8] - out[i + 5] * out[i + 7])
      - out[i + 1] * (out[i + 3] * out[i + 8] - out[i + 5] * out[i + 6])
      + out[i + 2] * (out[i + 3] * out[i + 7] - out[i + 4] * out[i + 6]);
  }
  if (vol < 0) {
    for (let i = 0; i < out.length; i += 9) {
      for (let k = 0; k < 3; k++) {
        const t = out[i + 3 + k];
        out[i + 3 + k] = out[i + 6 + k];
        out[i + 6 + k] = t;
      }
    }
  }
  return out;
}

const frac = (x) => x - Math.floor(x);

// Trapezoid tooth profile: returns a factor between root/tip and 1.
const teeth = (count, depth) => (theta) => {
  const t = frac((theta / TAU) * count);
  const rise = 0.18, top = 0.3;
  let k;
  if (t < rise) k = t / rise;
  else if (t < rise + top) k = 1;
  else if (t < rise * 2 + top) k = 1 - (t - rise - top) / rise;
  else k = 0;
  return 1 - depth * (1 - k);
};
const hex = () => (theta) => {
  const seg = TAU / 6;
  return Math.cos(seg / 2) / Math.cos(frac(theta / seg) * seg - seg / 2);
};
const knurl = (count, depth) => (theta, z) => 1 - depth * Math.abs(2 * frac((theta / TAU) * count + z * 0.08) - 1);
const lobes = (count, depth) => (theta) => 1 + depth * Math.cos(theta * count);

export const PARTS = {
  "spur-gear-24t": () => {
    const g = teeth(24, 0.14);
    return revolve([
      { r: 2.5, z: 0 }, { r: 26, z: 0, mod: g }, { r: 26, z: 8, mod: g },
      { r: 9, z: 8 }, { r: 9, z: 13 }, { r: 2.5, z: 13 },
    ], { segments: 24 * 12 });
  },
  "hex-standoff-m3": () => {
    const h = hex();
    return revolve([
      { r: 1.6, z: 0 }, { r: 4, z: 0, mod: h }, { r: 4, z: 20, mod: h }, { r: 1.6, z: 20 },
    ], { segments: 96 });
  },
  "helix-vase": () => {
    const rib = (theta) => 1 + 0.07 * Math.cos(theta * 9);
    return revolve([
      { r: 0, z: 0 }, { r: 30, z: 0, mod: rib }, { r: 36, z: 25, mod: rib }, { r: 30, z: 65, mod: rib },
      { r: 23, z: 100, mod: rib }, { r: 28, z: 130, mod: rib },
      { r: 26.2, z: 130, mod: rib }, { r: 21.2, z: 100, mod: rib }, { r: 28.2, z: 65, mod: rib },
      { r: 34.2, z: 25, mod: rib }, { r: 28.6, z: 2.4, mod: rib }, { r: 0, z: 2.4 },
    ], { segments: 180, subdivide: 10, twist: 0.012 });
  },
  "knurled-knob": () => {
    const k = knurl(36, 0.06);
    return revolve([
      { r: 3, z: 0 }, { r: 16, z: 0 }, { r: 17, z: 1, mod: k }, { r: 17, z: 11, mod: k }, { r: 16, z: 12 },
      { r: 9, z: 12 }, { r: 9, z: 18 }, { r: 3, z: 18 },
    ], { segments: 288, subdivide: 4 });
  },
  "facet-planter": () =>
    revolve([
      { r: 0, z: 0 }, { r: 28, z: 0 }, { r: 44, z: 30 }, { r: 38, z: 62 }, { r: 42, z: 80 },
      { r: 39.6, z: 80 }, { r: 35.6, z: 62 }, { r: 41.6, z: 30 }, { r: 26.5, z: 3 }, { r: 0, z: 3 },
    ], { segments: 10, subdivide: 8, twist: 0.02 }),
  "cable-spool": () =>
    revolve([
      { r: 5, z: 0 }, { r: 30, z: 0 }, { r: 30, z: 2.5 }, { r: 11, z: 2.5 }, { r: 11, z: 30 },
      { r: 30, z: 30 }, { r: 30, z: 32.5 }, { r: 5, z: 32.5 },
    ], { segments: 120 }),
  "timing-pulley-20t": () => {
    const g = teeth(20, 0.12);
    return revolve([
      { r: 2.5, z: 0 }, { r: 8.5, z: 0 }, { r: 8.5, z: 1.2 }, { r: 6.4, z: 1.2, mod: g }, { r: 6.4, z: 8.2, mod: g },
      { r: 8.5, z: 8.2 }, { r: 8.5, z: 9.4 }, { r: 5, z: 9.4 }, { r: 5, z: 15 }, { r: 2.5, z: 15 },
    ], { segments: 20 * 12 });
  },
  "tri-lobe-handwheel": () => {
    const l = lobes(3, 0.2);
    return revolve([
      { r: 4, z: 0 }, { r: 24, z: 0, mod: l }, { r: 25, z: 1.5, mod: l }, { r: 25, z: 6.5, mod: l }, { r: 24, z: 8, mod: l },
      { r: 10, z: 8 }, { r: 10, z: 18 }, { r: 4, z: 18 },
    ], { segments: 180 });
  },
};

export const STARTER_CATALOG = [
  { slug: "spur-gear-24t", name: "Spur Gear 24T", category: "Mechanical", tagline: "Module 2 drive gear with boss and 5 mm bore.", description: "A 24-tooth spur gear for light drivetrains, robots and jigs. The raised boss takes a grub screw, and the tooth form is tuned to print without supports, teeth down.", file: 400, print: 1100 },
  { slug: "timing-pulley-20t", name: "Timing Pulley 20T", category: "Mechanical", tagline: "Flanged belt pulley for 6 mm belts.", description: "Twenty-tooth flanged pulley with a 5 mm bore and an extended hub. Printed in nylon it runs quietly on small motion systems.", file: 350, print: 900 },
  { slug: "hex-standoff-m3", name: "Hex Standoff M3 × 20", category: "Hardware", tagline: "Board spacer you can tighten with a 7 mm driver.", description: "Hex-bodied spacer with a through hole sized for M3 screws. Sold as a file for unlimited prints, or printed in packs of one.", file: 200, print: 350 },
  { slug: "knurled-knob", name: "Knurled Thumb Knob", category: "Hardware", tagline: "34 mm grip with a diagonal knurl.", description: "A thumb knob with a real knurl that your fingers can feel. Presses onto a 6 mm shaft or takes a captive nut with a little heat.", file: 300, print: 750 },
  { slug: "tri-lobe-handwheel", name: "Tri-Lobe Handwheel", category: "Hardware", tagline: "Three-lobe clamp knob for fixtures.", description: "Chunky three-lobe handwheel for clamps, camera rigs and shop jigs. Rounded edges, flat base, prints clean with no supports.", file: 300, print: 850 },
  { slug: "cable-spool", name: "Cable Spool 60", category: "Workshop", tagline: "Winds 5 m of wire, solder or filament samples.", description: "A 60 mm spool with a 10 mm arbor hole. Stack them on a dowel to keep hook-up wire and solder from tangling.", file: 250, print: 950 },
  { slug: "helix-vase", name: "Helix Vase", category: "Home", tagline: "Nine twisting ribs, 130 mm tall.", description: "A ribbed vase with a slow twist that catches the light. Prints as a solid-walled vessel, watertight in PETG.", file: 500, print: 2400 },
  { slug: "facet-planter", name: "Facet Planter", category: "Home", tagline: "Low-poly planter, 84 mm across.", description: "A faceted ten-sided planter with a gentle twist. Sized for a 3-inch nursery pot. Looks best in matte PLA.", file: 450, print: 2100 },
];
