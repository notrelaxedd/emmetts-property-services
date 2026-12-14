// A small WebGL model viewer. One shared GL context draws every model on the
// page and copies the result into each view's own 2D canvas, so a catalog grid
// of twenty parts doesn't need twenty GL contexts.

const VERT = `
attribute vec3 aPos; attribute vec3 aNor;
uniform vec3 uCenter; uniform float uScale, uYaw, uPitch, uAspect, uZoom, uZMin, uZSpan;
varying vec3 vN; varying float vH;
vec3 view(vec3 p){
  float c = cos(uYaw), s = sin(uYaw);
  p = vec3(c*p.x - s*p.y, s*p.x + c*p.y, p.z);
  vec3 v = vec3(p.x, p.z, -p.y);
  float cp = cos(uPitch), sp = sin(uPitch);
  return vec3(v.x, cp*v.y - sp*v.z, sp*v.y + cp*v.z);
}
void main(){
  vec3 v = view((aPos - uCenter) * uScale);
  vN = view(aNor);
  vH = (aPos.z - uZMin) / uZSpan;
  float d = -v.z;
  float w = 1.0 + d * 0.22;
  gl_Position = vec4(v.x * uZoom / uAspect, v.y * uZoom, d * 0.5 * w, w);
}`;

const FRAG = `
precision mediump float;
varying vec3 vN; varying float vH;
uniform float uClip, uLayers; uniform vec3 uColor, uAccent;
void main(){
  if (vH > uClip) discard;
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) { gl_FragColor = vec4(uAccent * (0.35 + 0.25 * step(0.5, fract(vH * uLayers * 0.5))), 1.0); return; }
  float d = max(dot(n, normalize(vec3(-0.45, 0.75, 0.55))), 0.0);
  float fill = max(dot(n, normalize(vec3(0.6, -0.2, 0.5))), 0.0);
  float rim = pow(1.0 - max(n.z, 0.0), 3.0);
  float layer = 0.93 + 0.07 * sin(vH * uLayers * 6.2832);
  vec3 c = uColor * (0.3 + 0.9 * d + 0.2 * fill) * layer + vec3(0.10, 0.11, 0.13) * (0.4 + rim) + uAccent * rim * 0.14;
  float hot = smoothstep(0.03, 0.0, uClip - vH) * step(uClip, 0.9995);
  gl_FragColor = vec4(mix(c, uAccent * 1.5, hot), 1.0);
}`;

let gl, glCanvas, prog, loc, failed = false;
const views = new Set();
let rafId = 0;

function init() {
  if (gl || failed) return !!gl;
  glCanvas = document.createElement("canvas");
  gl = glCanvas.getContext("webgl", { alpha: true, antialias: true, preserveDrawingBuffer: true });
  if (!gl) { failed = true; return false; }
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { failed = true; gl = null; return false; }
  gl.useProgram(prog);
  loc = {};
  for (const n of ["uCenter", "uScale", "uYaw", "uPitch", "uAspect", "uZoom", "uZMin", "uZSpan", "uClip", "uLayers", "uColor", "uAccent"]) loc[n] = gl.getUniformLocation(prog, n);
  loc.aPos = gl.getAttribLocation(prog, "aPos");
  loc.aNor = gl.getAttribLocation(prog, "aNor");
  gl.enable(gl.DEPTH_TEST);
  return true;
}

// Returns { tris, normals }. normals (one per triangle) are only read from
// binary files, and only used for our own previews, which store the original
// surface normal alongside reduced-detail geometry.
export function parseSTL(buffer) {
  const dv = new DataView(buffer);
  if (buffer.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (buffer.byteLength === 84 + n * 50) {
      const tris = new Float32Array(n * 9), normals = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        const o = 84 + i * 50;
        for (let k = 0; k < 3; k++) normals[i * 3 + k] = dv.getFloat32(o + k * 4, true);
        for (let k = 0; k < 9; k++) tris[i * 9 + k] = dv.getFloat32(o + 12 + k * 4, true);
      }
      return { tris, normals };
    }
  }
  const text = new TextDecoder("latin1").decode(buffer);
  const nums = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m;
  while ((m = re.exec(text))) nums.push(+m[1], +m[2], +m[3]);
  if (!nums.length || nums.length % 9) throw new Error("Not a readable STL");
  return { tris: new Float32Array(nums), normals: null };
}

// tris: Float32Array, nine numbers per triangle. normals: optional, three per triangle.
export function buildMesh(tris, normals = null) {
  if (!init()) return null;
  const n = tris.length / 3;
  const data = new Float32Array(n * 6);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 9) {
    let nx, ny, nz;
    if (normals) { nx = normals[i / 3]; ny = normals[i / 3 + 1]; nz = normals[i / 3 + 2]; }
    else {
      const ux = tris[i + 3] - tris[i], uy = tris[i + 4] - tris[i + 1], uz = tris[i + 5] - tris[i + 2];
      const vx = tris[i + 6] - tris[i], vy = tris[i + 7] - tris[i + 1], vz = tris[i + 8] - tris[i + 2];
      nx = uy * vz - uz * vy; ny = uz * vx - ux * vz; nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
    }
    for (let v = 0; v < 3; v++) {
      const o = (i / 3 + v) * 6;
      for (let a = 0; a < 3; a++) {
        const val = tris[i + v * 3 + a];
        data[o + a] = val;
        if (val < min[a]) min[a] = val;
        if (val > max[a]) max[a] = val;
      }
      data[o + 3] = nx; data[o + 4] = ny; data[o + 5] = nz;
    }
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return {
    buf, count: n, size,
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    scale: 2 / (Math.hypot(...size) || 1),
    zMin: min[2], zSpan: size[2] || 1,
  };
}

const meshCache = new Map();
export function loadMesh(url) {
  if (!meshCache.has(url)) {
    meshCache.set(url, fetch(url).then((r) => { if (!r.ok) throw new Error("No model"); return r.arrayBuffer(); }).then((b) => {
      const { tris, normals } = parseSTL(b);
      return buildMesh(tris, url.endsWith("/preview") ? normals : null);
    }));
  }
  return meshCache.get(url);
}

const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const ACCENT = hexRgb("#ff6a2b");

function draw(view) {
  const { canvas, mesh } = view;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
  if (!w || !h || !mesh) return;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  if (glCanvas.width !== w || glCanvas.height !== h) { glCanvas.width = w; glCanvas.height = h; }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buf);
  gl.enableVertexAttribArray(loc.aPos);
  gl.enableVertexAttribArray(loc.aNor);
  gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 24, 0);
  gl.vertexAttribPointer(loc.aNor, 3, gl.FLOAT, false, 24, 12);
  gl.uniform3fv(loc.uCenter, mesh.center);
  gl.uniform1f(loc.uScale, mesh.scale);
  gl.uniform1f(loc.uYaw, view.yaw);
  gl.uniform1f(loc.uPitch, view.pitch);
  gl.uniform1f(loc.uAspect, w / h);
  gl.uniform1f(loc.uZoom, view.zoom * Math.min(1, w / h));
  gl.uniform1f(loc.uZMin, mesh.zMin);
  gl.uniform1f(loc.uZSpan, mesh.zSpan);
  gl.uniform1f(loc.uClip, view.clip);
  gl.uniform1f(loc.uLayers, Math.max(8, Math.min(90, mesh.zSpan / 0.6)));
  gl.uniform3fv(loc.uColor, view.color);
  gl.uniform3fv(loc.uAccent, ACCENT);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(glCanvas, 0, 0);
}

function loop(t) {
  rafId = 0;
  let again = false;
  for (const v of views) {
    if (!v.canvas.isConnected) { views.delete(v); continue; }
    if (!v.visible) continue;
    const dt = Math.min(0.05, (t - (v.last || t)) / 1000);
    v.last = t;
    if (v.spinning && !v.dragging) { v.yaw += dt * v.speed; v.dirty = true; }
    if (v.tick && v.tick(v, dt)) v.dirty = true;
    if (v.dirty) { draw(v); v.dirty = false; }
    if (v.spinning || v.tick || v.dragging) again = true;
  }
  if (again) rafId = requestAnimationFrame(loop);
}
const kick = () => { if (!rafId) rafId = requestAnimationFrame(loop); };

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

// options: mesh | url, spin ('always' | 'hover' | 'none'), interactive, color (hex), tick(view, dt)
export function mount(canvas, opts = {}) {
  if (!init()) { canvas.classList.add("no-gl"); return null; }
  const view = {
    canvas, mesh: null, yaw: opts.yaw ?? -0.6, pitch: opts.pitch ?? 0.5, zoom: opts.zoom ?? 0.92, clip: 2,
    color: hexRgb(opts.color || "#aab4bd"), speed: opts.speed ?? 0.5,
    spinning: opts.spin === "always" && !still, tick: still ? null : opts.tick || null, visible: true, dirty: true, dragging: false,
    setColor(hex) { view.color = hexRgb(hex); view.dirty = true; kick(); },
    setMesh(m) { view.mesh = m; view.dirty = true; kick(); },
    refresh() { view.dirty = true; kick(); },
  };
  views.add(view);
  Promise.resolve(opts.mesh || (opts.url ? loadMesh(opts.url) : null)).then((m) => { if (m) view.setMesh(m); canvas.classList.add("ready"); }).catch(() => canvas.classList.add("no-gl"));

  new IntersectionObserver(([e]) => { view.visible = e.isIntersecting; view.last = 0; if (view.visible) { view.dirty = true; kick(); } }).observe(canvas);
  new ResizeObserver(() => view.refresh()).observe(canvas);

  if (opts.spin === "hover" && !still) {
    const host = canvas.closest("[data-spin-host]") || canvas;
    host.addEventListener("pointerenter", () => { view.spinning = true; view.last = 0; kick(); });
    host.addEventListener("pointerleave", () => { view.spinning = false; });
  }
  if (opts.interactive) {
    canvas.style.touchAction = "none";
    canvas.style.cursor = "grab";
    let px = 0, py = 0;
    canvas.addEventListener("pointerdown", (e) => { view.dragging = true; px = e.clientX; py = e.clientY; canvas.setPointerCapture(e.pointerId); canvas.style.cursor = "grabbing"; kick(); });
    canvas.addEventListener("pointermove", (e) => {
      if (!view.dragging) return;
      view.yaw -= (e.clientX - px) * 0.01;
      view.pitch = Math.max(-0.2, Math.min(1.5, view.pitch + (e.clientY - py) * 0.008));
      px = e.clientX; py = e.clientY; view.dirty = true;
    });
    const up = () => { view.dragging = false; view.last = 0; canvas.style.cursor = "grab"; };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [0.15, 0], ArrowRight: [-0.15, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] }[e.key];
      if (!step) return;
      e.preventDefault();
      view.yaw += step[0];
      view.pitch = Math.max(-0.2, Math.min(1.5, view.pitch + step[1]));
      view.refresh();
    });
  }
  kick();
  return view;
}

export function unmountAll() { views.clear(); }

// The hero part: a helical-look gear generated in the browser, so the landing
// page animation never depends on a network request.
export function heroGear() {
  const TAU = Math.PI * 2, teeth = 18, seg = teeth * 14;
  const frac = (x) => x - Math.floor(x);
  const tooth = (theta) => {
    const t = frac((theta / TAU) * teeth);
    const k = t < 0.18 ? t / 0.18 : t < 0.48 ? 1 : t < 0.66 ? 1 - (t - 0.48) / 0.18 : 0;
    return 1 - 0.15 * (1 - k);
  };
  const profile = [
    [4, 0, 0], [30, 0, 1], [30, 12, 1], [13, 12, 0], [13, 20, 0], [10, 20, 0], [10, 26, 0], [4, 26, 0],
  ];
  const pts = [];
  profile.forEach((a, j) => {
    const b = profile[(j + 1) % profile.length];
    const steps = a[2] && b[2] ? 8 : 1;
    for (let s = 0; s < steps; s++) { const t = s / steps; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2]]); }
  });
  const at = (i, j) => {
    const [r0, z, m] = pts[j];
    const th = ((i % seg) / seg) * TAU;
    const r = r0 * (m ? tooth(th) : 1);
    const ang = th + (m ? z * 0.018 : 0);
    return [r * Math.cos(ang), r * Math.sin(ang), z];
  };
  const out = [];
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < pts.length; j++) {
      const j2 = (j + 1) % pts.length;
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j2), d = at(i, j2);
      out.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  return buildMesh(new Float32Array(out));
}
