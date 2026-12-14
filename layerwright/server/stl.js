// STL reading, measuring, decimating and writing. Triangles are held as a flat
// Float32Array of xyz positions, nine numbers per triangle, in millimetres.

const MAX_TRIANGLES = 5_000_000;

function isBinary(buf) {
  if (buf.length < 84) return false;
  const n = buf.readUInt32LE(80);
  return buf.length === 84 + n * 50;
}

export function parseSTL(buf) {
  if (isBinary(buf)) {
    const n = buf.readUInt32LE(80);
    if (n > MAX_TRIANGLES) throw new Error("Model has too many triangles");
    const out = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) {
      const o = 84 + i * 50 + 12;
      for (let k = 0; k < 9; k++) out[i * 9 + k] = buf.readFloatLE(o + k * 4);
    }
    return out;
  }
  const text = buf.toString("latin1");
  if (!/^\s*solid/i.test(text)) throw new Error("Not a valid STL file");
  const nums = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m;
  while ((m = re.exec(text))) {
    nums.push(+m[1], +m[2], +m[3]);
    if (nums.length > MAX_TRIANGLES * 9) throw new Error("Model has too many triangles");
  }
  if (nums.length === 0 || nums.length % 9) throw new Error("Not a valid STL file");
  return new Float32Array(nums);
}

// Volume by summed signed tetrahedra, surface area, and bounding box.
export function measure(tris) {
  let vol = 0;
  let area = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 9) {
    const ax = tris[i], ay = tris[i + 1], az = tris[i + 2];
    const bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5];
    const cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
    if (!Number.isFinite(ax + ay + az + bx + by + bz + cx + cy + cz)) throw new Error("Model contains invalid coordinates");
    vol += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
    for (let k = 0; k < 9; k++) {
      const v = tris[i + k];
      const a = k % 3;
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  const round = (n) => Math.round(n * 100) / 100;
  return {
    triangles: tris.length / 9,
    volumeCm3: round(Math.abs(vol) / 6 / 1000),
    areaCm2: round(area / 100),
    size: [round(max[0] - min[0]), round(max[1] - min[1]), round(max[2] - min[2])],
    signedVolume: vol,
  };
}

// Vertex-clustering decimation: snap every vertex to a coarse grid and drop the
// triangles that collapse. Used to build the public preview of a model that is
// for sale, so the shop window never hands out the full-resolution file. Each
// kept triangle carries the normal of the original surface, so the preview
// still shades smoothly even though its geometry is coarse.
export function decimate(tris, cells = 96) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i++) {
    const a = i % 3;
    if (tris[i] < min[a]) min[a] = tris[i];
    if (tris[i] > max[a]) max[a] = tris[i];
  }
  const span = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const step = span / cells;
  const snap = (v, a) => Math.round((v - min[a]) / step);
  const out = [];
  const normals = [];
  for (let i = 0; i < tris.length; i += 9) {
    const k = [];
    for (let v = 0; v < 3; v++) k.push([snap(tris[i + v * 3], 0), snap(tris[i + v * 3 + 1], 1), snap(tris[i + v * 3 + 2], 2)]);
    const same = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
    if (same(k[0], k[1]) || same(k[1], k[2]) || same(k[0], k[2])) continue;
    for (const p of k) out.push(min[0] + p[0] * step, min[1] + p[1] * step, min[2] + p[2] * step);
    const ux = tris[i + 3] - tris[i], uy = tris[i + 4] - tris[i + 1], uz = tris[i + 5] - tris[i + 2];
    const vx = tris[i + 6] - tris[i], vy = tris[i + 7] - tris[i + 1], vz = tris[i + 8] - tris[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals.push(nx / len, ny / len, nz / len);
  }
  return { tris: new Float32Array(out), normals: new Float32Array(normals) };
}

// normals: optional per-triangle normals to store instead of computed ones.
export function writeSTL(tris, header = "Layerwright", normals = null) {
  const n = tris.length / 9;
  const buf = Buffer.alloc(84 + n * 50);
  buf.write(header.slice(0, 79), 0, "latin1");
  buf.writeUInt32LE(n, 80);
  for (let i = 0; i < n; i++) {
    const t = i * 9;
    const ux = tris[t + 3] - tris[t], uy = tris[t + 4] - tris[t + 1], uz = tris[t + 5] - tris[t + 2];
    const vx = tris[t + 6] - tris[t], vy = tris[t + 7] - tris[t + 1], vz = tris[t + 8] - tris[t + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    let len = Math.hypot(nx, ny, nz) || 1;
    if (normals) { nx = normals[i * 3]; ny = normals[i * 3 + 1]; nz = normals[i * 3 + 2]; len = 1; }
    const o = 84 + i * 50;
    buf.writeFloatLE(nx / len, o);
    buf.writeFloatLE(ny / len, o + 4);
    buf.writeFloatLE(nz / len, o + 8);
    for (let k = 0; k < 9; k++) buf.writeFloatLE(tris[t + k], o + 12 + k * 4);
  }
  return buf;
}
