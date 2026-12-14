// Layerwright storefront: a small client-side app. Each route is a function
// that paints into <main>; all prices come from the server.
import { api, html, raw, money, bytes, date, dateTime, hours, toast, busy, formData, reveal, SWATCH, LOGO } from "./lib.js";
import * as viewer from "./viewer.js";

const app = document.getElementById("app");
const state = { user: null, config: null, products: null };

// ---------- cart (kept in this browser) ----------

const cart = {
  items: JSON.parse(localStorage.getItem("lw_cart") || "[]"),
  save() { localStorage.setItem("lw_cart", JSON.stringify(this.items)); paintHeader(true); },
  add(item) {
    const same = this.items.find((i) => i.kind === item.kind && i.slug === item.slug && i.fileId === item.fileId && JSON.stringify(i.settings) === JSON.stringify(item.settings));
    if (same && item.kind !== "file") same.qty = Math.min(500, same.qty + item.qty);
    else if (!same) this.items.push(item);
    this.save();
  },
  clear() { this.items = []; this.save(); },
};

// ---------- shell ----------

function paintHeader(bump = false) {
  const n = cart.items.length;
  document.getElementById("top-actions").innerHTML = html`
    ${state.user
      ? html`${state.user.role === "admin" ? html`<a class="link wide" href="/admin" data-external>Staff</a>` : ""}<a class="link" href="/account">Account</a>`
      : html`<a class="link" href="/login">Sign in</a>`}
    <a class="btn small cart-link" href="/cart">Cart${n ? html`<span class="cart-count ${bump ? "bump" : ""}">${n}</span>` : ""}</a>`;
  const path = location.pathname;
  document.querySelectorAll("#nav a").forEach((a) => a.classList.toggle("on", path.startsWith(a.getAttribute("href"))));
}

const go = (path, replace = false) => {
  if (replace) history.replaceState(null, "", path); else history.pushState(null, "", path);
  route();
};

document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.hasAttribute("download") || a.hasAttribute("data-external")) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || url.pathname.startsWith("/api") || url.pathname.startsWith("/admin")) return;
  e.preventDefault();
  go(url.pathname + url.search);
});
window.addEventListener("popstate", route);
document.getElementById("menu-btn").addEventListener("click", (e) => {
  const open = document.getElementById("nav").classList.toggle("open");
  e.currentTarget.setAttribute("aria-expanded", open);
});

// ---------- shared pieces ----------

const cfg = () => state.config;
const material = (id) => cfg().materials.find((m) => m.id === id);
const swatchDots = (colors) => html`<span class="dots">${colors.map((c) => html`<i title="${c}" style="background:${SWATCH[c] || "#888"}"></i>`)}</span>`;
const meter = (n) => html`<span class="meter" role="img" aria-label="${n} of 5">${[1, 2, 3, 4, 5].map((i) => html`<i class="${i <= n ? "on" : ""}"></i>`)}</span>`;
const dims = (m) => `${m.size[0]} × ${m.size[1]} × ${m.size[2]} mm`;

async function products() {
  state.products ||= await api("/products");
  return state.products;
}

function thumb(p) {
  return p.hasImage
    ? html`<img src="/api/products/${p.slug}/image" alt="${p.name}" loading="lazy">`
    : html`<canvas data-model="/api/products/${p.slug}/preview" role="img" aria-label="3D preview of ${p.name}"></canvas>`;
}

function productCard(p) {
  return html`<a class="card ticks" href="/catalog/${p.slug}" data-reveal data-spin-host>
    <div class="thumb">${thumb(p)}<span class="tag">${p.category}</span></div>
    <div class="card-body">
      <h3>${p.name}</h3>
      <p>${p.tagline}</p>
      <div class="prices">
        ${p.filePriceCents != null ? html`<div><span class="tag">File</span>${money(p.filePriceCents)}</div>` : ""}
        ${p.printPriceCents != null ? html`<div><span class="tag">Printed from</span>${money(p.printPriceCents)}</div>` : ""}
      </div>
    </div></a>`;
}

function mountModels(root, opts = {}) {
  root.querySelectorAll("canvas[data-model]").forEach((c) => viewer.mount(c, { url: c.dataset.model, spin: "hover", speed: 1.2, zoom: 0.8, ...opts }));
}

function pipeline(order, big = false) {
  if (order.status === "cancelled") return html`<div class="notice warn"><p>This order was cancelled.</p></div>`;
  const steps = order.digitalOnly ? ["received", "delivered"] : cfg().statuses.filter((s) => order.shipMethod !== "pickup" || s !== "shipped");
  const at = Math.max(0, steps.indexOf(order.status));
  return html`<ol class="pipe ${big ? "big" : ""}" aria-label="Order progress: ${order.statusLabel}">
    ${steps.map((s, i) => html`<li class="${i <= at ? "done" : ""} ${i === at ? "now" : ""}">${s === "delivered" && order.shipMethod === "pickup" ? "Picked up" : cfg().statusLabels[s]}</li>`)}</ol>`;
}

const payBadge = (s) => html`<span class="badge ${s === "paid" ? "ok" : s === "refunded" ? "err" : "warn"}">${s === "paid" ? "Paid" : s === "refunded" ? "Refunded" : "Awaiting payment"}</span>`;
const settingsLine = (s) => {
  if (!s) return "";
  const m = material(s.material);
  const parts = [m?.name, s.color];
  if (s.layerHeight) parts.push(`${s.layerHeight} mm`, `${s.infill}% ${s.pattern}`, `${s.walls} walls`, s.supports === "auto" ? "supports" : null, s.finish !== "as-printed" ? cfg().finishes.find((f) => f.id === s.finish)?.name : null, s.leadTime === "rush" ? "rush" : null);
  return parts.filter(Boolean).join(" · ");
};

function needLogin() {
  if (state.user) return false;
  go(`/login?next=${encodeURIComponent(location.pathname)}`, true);
  return true;
}

const page = (inner) => { app.innerHTML = html`<div class="wrap page">${inner}</div>`; };
const loading = () => page(html`<div class="skeleton"></div>`);
const title = (t) => { document.title = t ? `${t} — Layerwright` : "Layerwright — 3D printing, design files and custom parts"; };

// ---------- home ----------

async function home() {
  title("");
  const list = await products();
  const c = cfg();
  const bv = c.buildVolume;
  app.innerHTML = html`
  <section class="hero"><div class="wrap">
    <div>
      <div class="eyebrow"><span class="tag">Additive manufacturing · made to order</span></div>
      <h1><span><i>Parts, built</i></span><span><i>a layer</i></span><span><i>at a time.</i></span></h1>
      <p class="lede">Upload a model and get a price in seconds. Buy print-ready design files. Or tell us what you need and we'll draw it, print it and ship it.</p>
      <div class="cta">
        <a class="btn primary" href="/print">Price my file <span class="arrow">→</span></a>
        <a class="btn" href="/catalog">Browse the catalog</a>
      </div>
      <div class="specs">
        <div><b>${bv.x} mm</b><span class="tag">Build cube</span></div>
        <div><b>${c.materials.length}</b><span class="tag">Materials</span></div>
        <div><b>${c.layerHeights[0].id}–${c.layerHeights.at(-1).id}</b><span class="tag">Layer mm</span></div>
        <div><b>${c.leadTimes.at(-1).days}-day</b><span class="tag">Rush option</span></div>
      </div>
    </div>
    <div class="stage ticks hot" data-reveal>
      <canvas id="hero-canvas" role="img" aria-label="Animation of a gear being 3D printed layer by layer"></canvas>
      <div class="hud tl"><span class="live"></span>Print simulation<br>Part <b>LW-GEAR-18T</b></div>
      <div class="hud tr">Layer <b id="hud-layer">0</b> / 130<br>Z <b id="hud-z">0.00</b> mm</div>
      <div class="bar"><i id="hud-bar"></i></div>
      <div class="hud bl">Nozzle <b>215 °C</b> · Bed <b>60 °C</b></div>
      <div class="hud br">PLA · 0.20 mm · 20% gyroid</div>
      <div class="bed"><span>⌀ 60.0</span></div>
    </div>
  </div></section>

  <section class="band"><div class="wrap">
    <div class="band-head"><div><div class="eyebrow"><span class="tag">Four ways to work with us</span></div><h2>Pick your lane</h2></div></div>
    <div class="lanes" data-reveal>
      <a class="lane" href="/print"><span class="num">01</span><h3>Print my file</h3><p>Upload an STL. Choose filament, infill, layer height and finish. See the price change as you go.</p><span class="go">Get a price <span>→</span></span></a>
      <a class="lane" href="/catalog"><span class="num">02</span><h3>Buy the print</h3><p>Order a part from our catalog, printed in the material and colour you choose, and shipped to you.</p><span class="go">Shop parts <span>→</span></span></a>
      <a class="lane" href="/catalog"><span class="num">03</span><h3>Buy the file</h3><p>Own a printer? Buy the design file and download it to print as many as you like.</p><span class="go">Shop files <span>→</span></span></a>
      <a class="lane" href="/design"><span class="num">04</span><h3>Custom design</h3><p>No model yet? Describe the part, attach a sketch or photo, and we'll quote the design work.</p><span class="go">Start a request <span>→</span></span></a>
    </div>
  </div></section>

  <section class="band"><div class="wrap">
    <div class="band-head">
      <div><div class="eyebrow"><span class="tag">Catalog</span></div><h2>Ready to print</h2><p>Every part is available as a download, a finished print, or both.</p></div>
      <a class="btn" href="/catalog">All ${list.length} parts <span class="arrow">→</span></a>
    </div>
    <div class="grid">${list.slice(0, 4).map(productCard)}</div>
  </div></section>

  <section class="band"><div class="wrap">
    <div class="band-head"><div><div class="eyebrow"><span class="tag">From upload to doorstep</span></div><h2>How an order moves</h2><p>Every order has a live tracker, so you always know which bench your part is on.</p></div></div>
    <div class="steps" data-reveal>
      <div><h3>Received</h3><p>Your file and settings land in our queue.</p></div>
      <div><h3>In queue</h3><p>We slice it and assign a machine.</p></div>
      <div><h3>Printing</h3><p>Layer by layer, on calibrated printers.</p></div>
      <div><h3>Finishing</h3><p>Supports off, edges cleaned, sanded if asked.</p></div>
      <div><h3>Quality check</h3><p>Measured and inspected before it's packed.</p></div>
      <div><h3>Shipped</h3><p>Tracking number lands on your order page.</p></div>
    </div>
  </div></section>

  <section class="band"><div class="wrap">
    <div class="panel ticks cta-band" data-reveal>
      <div><div class="eyebrow"><span class="tag">Already ordered?</span></div><h2>Track your order</h2><p class="muted" style="margin:0.8rem 0 0">Enter your order number and the email you used. No sign-in needed.</p></div>
      <form class="form" id="track-mini">
        <div class="form-2">
          <label class="field"><span>Order number</span><input type="text" name="number" placeholder="LW-XXXXXXX" required autocomplete="off"></label>
          <label class="field"><span>Email</span><input type="email" name="email" required autocomplete="email"></label>
        </div>
        <button class="btn primary">Track order <span class="arrow">→</span></button>
      </form>
    </div>
  </div></section>`;

  mountModels(app);
  document.getElementById("track-mini").addEventListener("submit", (e) => {
    e.preventDefault();
    const d = formData(e.target);
    go(`/track?number=${encodeURIComponent(d.number)}&email=${encodeURIComponent(d.email)}`);
  });

  // Hero: the gear "prints" from the bed up, holds, then starts over.
  const layerEl = document.getElementById("hud-layer"), zEl = document.getElementById("hud-z"), barEl = document.getElementById("hud-bar");
  const hud = (p) => { layerEl.textContent = Math.round(p * 130); zEl.textContent = (p * 26).toFixed(2); barEl.style.width = p * 100 + "%"; };
  let t = 0;
  const v = viewer.mount(document.getElementById("hero-canvas"), {
    mesh: viewer.heroGear(), spin: "always", speed: 0.35, pitch: 0.62, zoom: 0.95, interactive: true, color: "#b9c2ca",
    tick(view, dt) {
      t = (t + dt) % 16;
      const p = Math.min(1, t / 11);
      view.clip = p >= 1 ? 2 : p;
      hud(p);
      return true;
    },
  });
  if (v && !v.tick) hud(1);
}

// ---------- catalog ----------

async function catalog() {
  title("Catalog");
  const list = await products();
  const cats = ["All", ...new Set(list.map((p) => p.category))];
  page(html`
    <div class="page-head">
      <div><div class="eyebrow"><span class="tag">Catalog · ${list.length} parts</span></div><h1>Parts and files</h1><p>Buy the design file and print it yourself, or have us print it in the material and colour you pick.</p></div>
      <div class="filters" role="group" aria-label="Filter by category">${cats.map((c, i) => html`<button class="chip ${i ? "" : "on"}" data-cat="${c}">${c}</button>`)}</div>
    </div>
    <div class="grid" id="grid"></div>`);
  const grid = document.getElementById("grid");
  const paint = (cat) => {
    const shown = list.filter((p) => cat === "All" || p.category === cat);
    grid.innerHTML = shown.length ? html`${shown.map(productCard)}` : html`<div class="empty"><h3>Nothing here yet</h3><p>New parts are added regularly.</p></div>`;
    mountModels(grid);
    reveal(grid);
  };
  app.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
    app.querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === b));
    paint(b.dataset.cat);
  }));
  paint("All");
}

async function product({ slug }) {
  let p;
  try { p = await api(`/products/${encodeURIComponent(slug)}`); } catch { return notFound(); }
  title(p.name);
  const c = cfg();
  const m = p.metrics;
  page(html`
    <p class="tag" style="margin-bottom:1.5rem"><a href="/catalog">Catalog</a> / ${p.category}</p>
    <div class="split">
      <div class="viewer">
        <div class="stage ticks hot">
          ${p.hasPreview ? html`<canvas id="pv" tabindex="0" role="img" aria-label="Rotatable 3D preview of ${p.name}. Use arrow keys to rotate."></canvas>` : p.hasImage ? html`<img src="/api/products/${p.slug}/image" alt="${p.name}" style="width:100%;height:100%;object-fit:contain">` : ""}
          <div class="hud tl">${p.category}<br><b>${p.slug.toUpperCase()}</b></div>
          ${p.hasPreview ? html`<div class="hud br">Drag to rotate</div>` : ""}
        </div>
        ${m ? html`<div class="dims">
          <div><span class="tag">X</span><b>${m.size[0]} mm</b></div>
          <div><span class="tag">Y</span><b>${m.size[1]} mm</b></div>
          <div><span class="tag">Z</span><b>${m.size[2]} mm</b></div>
          <div><span class="tag">Volume</span><b>${m.volumeCm3} cm³</b></div>
        </div>` : ""}
        ${p.hasPreview && p.filePriceCents != null ? html`<p class="tag hint">Preview is reduced detail. The file you buy is full resolution.</p>` : ""}
      </div>
      <div>
        <div class="eyebrow"><span class="tag">${p.category}</span></div>
        <h1 style="font-size:clamp(2rem,4vw,3rem)">${p.name}</h1>
        <p class="muted" style="font-size:1.1rem;margin:0.8rem 0 1rem">${p.tagline}</p>
        <p>${p.description}</p>
        <div class="buy">
          ${p.printPriceCents != null ? html`<form class="panel ticks" id="buy-print">
            <div class="buy-head"><div><span class="tag">Option A</span><h3>Printed and shipped</h3></div><span class="price" id="print-price"></span></div>
            <label class="field"><span>Material</span><select name="material">${c.materials.map((x) => html`<option value="${x.id}">${x.name} — ${x.blurb}</option>`)}</select></label>
            <div class="field"><span class="legend">Colour · <span id="color-name"></span></span><div class="swatches" id="swatches"></div></div>
            <div class="row">
              <div class="stepper"><button type="button" data-step="-1" aria-label="Decrease quantity">−</button><input type="number" name="qty" value="1" min="1" max="500" aria-label="Quantity"><button type="button" data-step="1" aria-label="Increase quantity">+</button></div>
              <button class="btn primary grow">Add print to cart</button>
            </div>
          </form>` : ""}
          ${p.filePriceCents != null ? html`<div class="panel ticks">
            <div class="buy-head"><div><span class="tag">${p.printPriceCents != null ? "Option B" : "Design file"}</span><h3>Design file</h3></div><span class="price">${money(p.filePriceCents)}</span></div>
            <p class="muted" style="margin:0">Full-resolution ${(p.fileFormat || "stl").toUpperCase()}${m ? html`, ${m.triangles.toLocaleString()} triangles` : ""}. Download from your account as soon as payment clears. Print as many as you like for personal use.</p>
            <button class="btn" id="buy-file">Add file to cart</button>
          </div>` : ""}
        </div>
      </div>
    </div>`);

  let view = null;
  const pv = document.getElementById("pv");
  if (pv) view = viewer.mount(pv, { url: `/api/products/${p.slug}/preview`, spin: "always", speed: 0.4, zoom: 1.05, interactive: true });

  const form = document.getElementById("buy-print");
  if (form) {
    let color;
    const paint = () => {
      const mat = material(form.material.value);
      if (!mat.colors.includes(color)) color = mat.colors[0];
      document.getElementById("swatches").innerHTML = html`${mat.colors.map((x) => html`<label class="swatch" title="${x}"><input type="radio" name="color" value="${x}" ${x === color ? raw("checked") : ""}><span style="background:${SWATCH[x] || "#888"}"></span><span class="sr">${x}</span></label>`)}`;
      document.getElementById("color-name").textContent = color;
      const qty = Math.max(1, Math.min(500, +form.qty.value || 1));
      const unit = Math.round((p.printPriceCents * mat.catalogFactor) / 5) * 5;
      document.getElementById("print-price").textContent = money(unit * qty);
      view?.setColor(SWATCH[color] || "#aab4bd");
    };
    form.addEventListener("change", (e) => { if (e.target.name === "color") color = e.target.value; paint(); });
    form.addEventListener("input", paint);
    form.querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => { form.qty.value = Math.max(1, Math.min(500, (+form.qty.value || 1) + +b.dataset.step)); paint(); }));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      cart.add({ kind: "print", slug: p.slug, label: `${p.name} — printed`, settings: { material: form.material.value, color }, qty: Math.max(1, +form.qty.value || 1) });
      toast(`${p.name} added to your cart.`);
    });
    paint();
  }
  document.getElementById("buy-file")?.addEventListener("click", () => {
    cart.add({ kind: "file", slug: p.slug, label: `${p.name} — design file`, settings: null, qty: 1 });
    toast(`${p.name} file added to your cart.`);
  });
}

// ---------- print my file: upload + live quote ----------

function infillTile(pattern, pct, color = "#e8ecef") {
  if (pct >= 100) return { image: "none", size: "auto", solid: color };
  const s = Math.round(Math.max(5, 46 - pct * 0.52));
  let w = s, h = s, d;
  if (pattern === "grid") d = `M0 0H${s}M0 0V${s}`;
  else if (pattern === "cubic") d = `M0 0H${s}M0 0L${s} ${s}M${s} 0L0 ${s}`;
  else if (pattern === "honeycomb") { const a = s * 0.6; w = a * 1.732; h = a * 3; d = `M${w / 2} 0L${w} ${a / 2}V${a * 1.5}L${w / 2} ${a * 2}L0 ${a * 1.5}V${a / 2}ZM${w / 2} ${a * 2}V${h}`; }
  else d = `M0 ${s / 2}Q${s / 4} 0 ${s / 2} ${s / 2}T${s} ${s / 2}M${s / 2} 0Q${s} ${s / 4} ${s / 2} ${s / 2}T${s / 2} ${s}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2"/></svg>`;
  return { image: `url("data:image/svg+xml,${encodeURIComponent(svg)}")`, size: `${w}px ${h}px`, solid: "", d, w, h };
}
const patternIcon = (id) => {
  const t = infillTile(id, 55, "currentColor");
  return raw(`<svg viewBox="0 0 44 44" aria-hidden="true"><defs><pattern id="pt-${id}" width="${t.w}" height="${t.h}" patternUnits="userSpaceOnUse"><path d="${t.d}" fill="none" stroke="currentColor" stroke-width="1.2"/></pattern></defs><rect x="1" y="1" width="42" height="42" fill="url(#pt-${id})" stroke="currentColor" stroke-width="1.5"/></svg>`);
};

async function printMyFile() {
  title("Print my file");
  const c = cfg();
  const list = await products();
  const sample = list.find((p) => p.slug === "spur-gear-24t") || list.find((p) => p.hasPreview && p.metrics);
  const params = new URLSearchParams(location.search);
  let source = sample ? { type: "demo", slug: sample.slug, name: `${sample.name} (sample part)`, metrics: sample.metrics, url: `/api/products/${sample.slug}/preview` } : null;
  const s = { material: "pla", color: c.materials[0].colors[0], layerHeight: "0.20", infill: 20, pattern: "gyroid", walls: 3, supports: "none", finish: "as-printed", leadTime: "standard" };
  let qty = 1;

  const radio = (name, value, label, small) => html`<label><input type="radio" name="${name}" value="${value}" ${String(s[name]) === String(value) ? raw("checked") : ""}><span>${label}${small ? html`<small>${small}</small>` : ""}</span></label>`;

  page(html`
    <div class="page-head"><div>
      <div class="eyebrow"><span class="tag">Instant quote</span></div><h1>Print my file</h1>
      <p>Upload your model, dial in the settings, and watch the price update. What you see here is what you pay at checkout.</p>
    </div></div>
    <div class="split">
      <div class="stack">
        <div>
          <div class="stage ticks hot" style="aspect-ratio:5/4">
            <canvas id="pv" tabindex="0" role="img" aria-label="Rotatable 3D view of the model being quoted"></canvas>
            <div class="hud tl"><span class="tag">Model</span><br><b id="src-name"></b></div>
            <div class="hud br">Drag to rotate</div>
          </div>
          <div class="dims" id="dims"></div>
        </div>
        <label class="drop" id="drop">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>
          <b>${state.user ? "Drop your STL here, or click to choose" : "Sign in to upload your own file"}</b>
          <span class="muted">STL prices instantly. 3MF, OBJ and STEP go to a manual quote. Up to 60 MB.</span>
          <input type="file" id="file" accept=".stl,.3mf,.obj,.step,.stp">
        </label>
        <div id="src-note"></div>
        <form class="config panel" id="cfg">
          <fieldset><legend class="legend"><i>01</i>Filament<em id="mat-note"></em></legend>
            <div class="mats">${c.materials.map((m) => html`<label class="mat"><input type="radio" name="material" value="${m.id}" ${m.id === s.material ? raw("checked") : ""}><span><b>${m.name}</b><small>${m.blurb}</small></span></label>`)}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>02</i>Colour<em id="color-name"></em></legend><div class="swatches" id="swatches"></div></fieldset>
          <fieldset><legend class="legend"><i>03</i>Layer height<em>Finer layers look smoother and take longer</em></legend>
            <div class="seg tall">${c.layerHeights.map((l) => radio("layerHeight", l.id, l.name, l.label))}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>04</i>Infill density<em>How solid the inside is</em></legend>
            <div class="infill-row">
              <div class="infill-box" id="infill-box" aria-hidden="true"></div>
              <span class="infill-val" id="infill-val"></span>
              <input type="range" id="infill" min="0" max="${c.infillLevels.length - 1}" step="1" value="${c.infillLevels.indexOf(s.infill)}" aria-label="Infill density">
            </div>
          </fieldset>
          <fieldset><legend class="legend"><i>05</i>Infill pattern<em id="pattern-note"></em></legend>
            <div class="patterns">${c.infillPatterns.map((p) => html`<label class="pattern"><input type="radio" name="pattern" value="${p.id}" ${p.id === s.pattern ? raw("checked") : ""}><span>${patternIcon(p.id)}${p.name}</span></label>`)}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>06</i>Wall count<em>More walls, stronger shell</em></legend>
            <div class="seg">${c.wallCounts.map((w) => radio("walls", w, w))}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>07</i>Supports<em id="support-note"></em></legend>
            <div class="seg">${c.supports.map((x) => radio("supports", x.id, x.name))}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>08</i>Finish</legend>
            <div class="seg tall">${c.finishes.map((f) => radio("finish", f.id, f.name, f.cents ? `+ ${money(f.cents)} each` : "Included"))}</div>
          </fieldset>
          <fieldset><legend class="legend"><i>09</i>Turnaround</legend>
            <div class="seg tall">${c.leadTimes.map((l) => radio("leadTime", l.id, l.name, `${l.days} business days`))}</div>
          </fieldset>
        </form>
      </div>
      <aside class="ticket panel ticks hot" id="ticket" aria-live="polite">
        <div><span class="tag">Your quote</span></div>
        <div class="total"><span class="muted">Total</span><b id="q-total">—</b></div>
        <div class="gauges">
          <div><span class="tag">Weight</span><b id="q-grams">—</b></div>
          <div><span class="tag">Print time</span><b id="q-hours">—</b></div>
          <div><span class="tag">Ships in</span><b id="q-lead">—</b></div>
        </div>
        <div class="lines" id="q-lines"></div>
        <div class="row">
          <div class="stepper"><button type="button" data-step="-1" aria-label="Decrease quantity">−</button><input type="number" id="qty" value="1" min="1" max="500" aria-label="Quantity"><button type="button" data-step="1" aria-label="Increase quantity">+</button></div>
          <button class="btn primary grow" id="add">Add to cart</button>
        </div>
        <p class="tag" id="q-foot">Quantity breaks at 5, 10 and 25</p>
      </aside>
    </div>`);

  const $ = (id) => document.getElementById(id);
  const view = viewer.mount($("pv"), { spin: "always", speed: 0.4, interactive: true });
  const form = $("cfg");

  function paintSource() {
    $("src-name").textContent = source ? source.name : "No model";
    const m = source?.metrics;
    $("dims").innerHTML = m ? html`
      <div><span class="tag">Size</span><b>${dims(m)}</b></div>
      <div><span class="tag">Volume</span><b>${m.volumeCm3} cm³</b></div>
      <div><span class="tag">Surface</span><b>${m.areaCm2} cm²</b></div>
      <div><span class="tag">Triangles</span><b>${m.triangles.toLocaleString()}</b></div>` : "";
    $("src-note").innerHTML = source?.type === "demo"
      ? html`<div class="notice"><p>You're pricing a <b>sample part</b> so you can try the settings. ${state.user ? "Upload your own file above to get a real quote." : html`<a class="accent" href="/login?next=/print">Sign in</a> to upload your own file and order.`}</p></div>`
      : html`<div class="notice ok"><p><b>${source.name}</b> is loaded and fits the ${c.buildVolume.x} mm build volume. <a class="accent" href="#" id="use-sample">Back to the sample part</a></p></div>`;
    $("use-sample")?.addEventListener("click", (e) => { e.preventDefault(); go("/print", true); });
    $("add").textContent = source?.type === "demo" ? "Upload a file to order" : "Add to cart";
    if (source?.url) viewer.loadMesh(source.url).then((mesh) => mesh && view?.setMesh(mesh)).catch(() => {});
  }

  function paintControls() {
    const mat = material(s.material);
    if (!mat.colors.includes(s.color)) s.color = mat.colors[0];
    $("swatches").innerHTML = html`${mat.colors.map((x) => html`<label class="swatch" title="${x}"><input type="radio" name="color" value="${x}" ${x === s.color ? raw("checked") : ""}><span style="background:${SWATCH[x] || "#888"}"></span><span class="sr">${x}</span></label>`)}`;
    $("color-name").textContent = s.color;
    $("mat-note").textContent = `Holds shape to about ${mat.maxTemp} °C`;
    $("infill-val").textContent = s.infill + "%";
    const tile = infillTile(s.pattern, s.infill);
    Object.assign($("infill-box").style, { backgroundImage: tile.image, backgroundSize: tile.size, backgroundColor: tile.solid });
    $("pattern-note").textContent = c.infillPatterns.find((p) => p.id === s.pattern).blurb;
    $("support-note").textContent = c.supports.find((x) => x.id === s.supports).blurb;
    view?.setColor(SWATCH[s.color] || "#aab4bd");
  }

  let seq = 0, timer;
  async function quote() {
    if (!source) return;
    const mine = ++seq;
    try {
      const body = source.type === "demo" ? { slug: source.slug, settings: s, qty } : { fileId: source.fileId, settings: s, qty };
      const { quote: q } = await api(source.type === "demo" ? "/quote/demo" : "/quote", { method: "POST", body });
      if (mine !== seq) return;
      $("q-total").textContent = money(q.lineCents);
      $("q-grams").textContent = `${(q.grams * q.qty).toFixed(0)} g`;
      $("q-hours").textContent = hours(q.hours * q.qty);
      $("q-lead").textContent = `${q.leadDays} days`;
      $("q-lines").innerHTML = html`
        <div><span>Material, per part</span><span>${money(q.breakdown.materialCents)}</span></div>
        <div><span>Machine time, per part</span><span>${money(q.breakdown.machineCents)}</span></div>
        ${q.breakdown.finishCents ? html`<div><span>Finishing, per part</span><span>${money(q.breakdown.finishCents)}</span></div>` : ""}
        ${q.breakdown.rushFactor > 1 ? html`<div><span>Rush turnaround</span><span>× ${q.breakdown.rushFactor}</span></div>` : ""}
        ${q.discount ? html`<div><span>Quantity discount</span><span>− ${Math.round(q.discount * 100)}%</span></div>` : ""}
        <hr>
        <div><span>${q.qty} × ${money(q.unitCents)}</span><span>${money(q.unitCents * q.qty)}</span></div>
        <div><span>Setup and inspection</span><span>${money(q.setupCents)}</span></div>
        ${q.minimumApplied ? html`<div><span>Order minimum applies</span><span>${money(q.lineCents)}</span></div>` : ""}`;
      $("ticket").classList.remove("flash");
      void $("ticket").offsetWidth;
      $("ticket").classList.add("flash");
    } catch (e) { if (mine === seq) toast(e.message, "err"); }
  }
  const requote = () => { clearTimeout(timer); timer = setTimeout(quote, 90); };

  form.addEventListener("change", (e) => {
    const { name, value } = e.target;
    if (name in s) s[name] = name === "walls" ? +value : value;
    paintControls();
    requote();
  });
  $("infill").addEventListener("input", (e) => { s.infill = c.infillLevels[+e.target.value]; paintControls(); requote(); });
  const setQty = (n) => { qty = Math.max(1, Math.min(500, Math.floor(n) || 1)); $("qty").value = qty; requote(); };
  $("qty").addEventListener("change", (e) => setQty(+e.target.value));
  $("ticket").querySelectorAll("[data-step]").forEach((b) => b.addEventListener("click", () => setQty(qty + +b.dataset.step)));

  async function handleFile(file) {
    if (!file) return;
    if (!state.user) return go("/login?next=/print");
    const drop = $("drop");
    drop.querySelector("b").textContent = `Uploading ${file.name}…`;
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await api("/uploads", { method: "POST", form: fd });
      if (!r.quotable || !r.fits) {
        $("src-note").innerHTML = html`<div class="notice warn"><p><b>${r.file.name}</b> ${r.quotable ? `is larger than our ${c.buildVolume.x} mm build volume` : "can't be priced automatically"}. <a class="accent" href="/design?kind=print&file=${r.file.id}">Send it for a manual quote →</a></p></div>`;
      } else {
        source = { type: "file", fileId: r.file.id, name: r.file.name, metrics: r.file.metrics, url: `/api/files/${r.file.id}/download` };
        paintSource();
        requote();
        toast("Model measured. Here's your price.");
      }
    } catch (e) { toast(e.message, "err"); }
    drop.querySelector("b").textContent = "Drop your STL here, or click to choose";
  }
  $("file").addEventListener("change", (e) => { handleFile(e.target.files[0]); e.target.value = ""; });
  const drop = $("drop");
  if (!state.user) drop.addEventListener("click", (e) => { e.preventDefault(); go("/login?next=/print"); });
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => handleFile(e.dataTransfer.files[0]));

  $("add").addEventListener("click", () => {
    if (source?.type !== "file") { state.user ? $("file").click() : go("/login?next=/print"); return; }
    cart.add({ kind: "custom_print", fileId: source.fileId, label: `Your file — ${source.name}`, settings: { ...s }, qty });
    toast("Added to your cart.");
    go("/cart");
  });

  // Re-open a previous upload: /print?file=12
  const fileId = Number(params.get("file"));
  if (fileId && state.user) {
    try {
      const { file } = await api("/quote", { method: "POST", body: { fileId, settings: s, qty } });
      source = { type: "file", fileId, name: file.name, metrics: file.metrics, url: `/api/files/${fileId}/download` };
    } catch (e) { toast(e.message, "err"); }
  }
  paintSource();
  paintControls();
  quote();
}

// ---------- custom design request ----------

async function design() {
  title("Custom design");
  const params = new URLSearchParams(location.search);
  const kind = params.get("kind") === "print" ? "print" : "design";
  const attached = [];
  page(html`
    <div class="page-head"><div>
      <div class="eyebrow"><span class="tag">Made to order</span></div><h1>${kind === "print" ? "Manual print quote" : "Custom design"}</h1>
      <p>${kind === "print" ? "Some files need a person to look at them. Send it over and we'll come back with a price." : "Need a part that doesn't exist yet? Describe it, attach sketches, photos or measurements, and we'll quote the design work. You approve the price before anything starts."}</p>
    </div></div>
    <div class="two">
      <form class="panel ticks form" id="req">
        <label class="field"><span>Project title</span><input type="text" name="title" maxlength="120" required placeholder="Replacement knob for a 1970s amplifier"></label>
        <label class="field"><span>What do you need?</span><textarea name="description" required minlength="20" maxlength="4000" placeholder="What it's for, key dimensions, what it attaches to, how strong it needs to be…"></textarea></label>
        <div class="form-2">
          <label class="field"><span>Budget (optional)</span><input type="text" name="budget" maxlength="60" placeholder="Around $80"></label>
          <div class="field"><span>Deliverable</span>
            <label class="check"><input type="checkbox" name="wantsPrint" ${kind === "print" ? raw("checked disabled") : ""}><span>Print and ship the finished part to me<br><small class="muted">Leave unticked to receive the design file only.</small></span></label>
          </div>
        </div>
        <div class="field"><span class="legend">Attachments</span>
          <label class="drop" id="drop"><b>Add sketches, photos, PDFs or model files</b><span class="muted">PNG, JPG, PDF, STL, 3MF, OBJ, STEP. Up to 8 files.</span><input type="file" id="file" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.stl,.3mf,.obj,.step,.stp"></label>
          <div id="files"></div>
        </div>
        <p class="form-err" id="err" role="alert"></p>
        <button class="btn primary">${state.user ? "Send request" : "Sign in to send"} <span class="arrow">→</span></button>
      </form>
      <div class="stack">
        <div class="panel">
          <span class="tag">How it works</span>
          <ol class="timeline" style="margin-top:1rem">
            <li><b>You send the brief</b><span>The more dimensions, the better the quote.</span></li>
            <li><b>We review and quote</b><span>A fixed price, shown on your account page.</span></li>
            <li><b>You accept</b><span>Accepting turns the quote into an order.</span></li>
            <li><b>We deliver</b><span>The file lands in your account, and the print ships if you asked for one.</span></li>
          </ol>
        </div>
      </div>
    </div>`);
  const $ = (id) => document.getElementById(id);
  const paintFiles = () => {
    $("files").innerHTML = html`${attached.map((f, i) => html`<div class="item"><div class="grow"><b>${f.name}</b><div class="meta">${bytes(f.size)}</div></div><button type="button" class="btn ghost small" data-rm="${i}">Remove</button></div>`)}`;
    $("files").querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => { attached.splice(+b.dataset.rm, 1); paintFiles(); }));
  };
  const preset = Number(params.get("file"));
  if (preset && state.user) {
    const mine = await api("/uploads").catch(() => []);
    const f = mine.find((x) => x.id === preset);
    if (f) { attached.push(f); paintFiles(); }
  }
  if (!state.user) $("drop").addEventListener("click", (e) => { e.preventDefault(); go(`/login?next=${encodeURIComponent(location.pathname + location.search)}`); });
  $("file").addEventListener("change", async (e) => {
    for (const file of [...e.target.files].slice(0, 8 - attached.length)) {
      try {
        const fd = new FormData();
        fd.append("file", file);
        attached.push((await api("/uploads", { method: "POST", form: fd })).file);
        paintFiles();
      } catch (err) { toast(`${file.name}: ${err.message}`, "err"); }
    }
    e.target.value = "";
  });
  $("req").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!state.user) return go(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
    const d = formData(e.target);
    busy(e.target.querySelector("button.primary"), async () => {
      $("err").textContent = "";
      try {
        const r = await api("/requests", { method: "POST", body: { kind, title: d.title, description: d.description, budget: d.budget, wantsPrint: kind === "print" || !!d.wantsPrint, fileIds: attached.map((f) => f.id) } });
        toast("Request sent. We'll post a quote to your account.");
        go(`/account/requests/${r.number}`);
      } catch (err) { $("err").textContent = err.message; }
    });
  });
}

// ---------- materials ----------

function materials() {
  title("Materials");
  const c = cfg();
  page(html`
    <div class="page-head"><div><div class="eyebrow"><span class="tag">Data sheet</span></div><h1>Materials</h1><p>${c.materials.length} filaments on the shelf. Not sure which one? PLA for looks, PETG for tough, ASA for outdoors, TPU for anything that bends.</p></div>
      <a class="btn primary" href="/print">Price a part <span class="arrow">→</span></a></div>
    <div class="table-wrap" data-reveal><table>
      <thead><tr><th>Material</th><th>Best for</th><th>Strength</th><th>Flex</th><th class="num">Max temp</th><th class="num">Density</th><th>Colours</th></tr></thead>
      <tbody>${c.materials.map((m) => html`<tr><td><b>${m.name}</b></td><td class="muted">${m.blurb}</td><td>${meter(m.strength)}</td><td>${meter(m.flex)}</td><td class="num">${m.maxTemp} °C</td><td class="num">${m.density} g/cm³</td><td>${swatchDots(m.colors)}</td></tr>`)}</tbody>
    </table></div>
    <div class="grid" style="margin-top:1.5rem">
      <div class="panel" data-reveal><span class="tag">Layer heights</span><h3 style="margin:0.6rem 0">${c.layerHeights.map((l) => l.id).join(" / ")} mm</h3><p class="muted" style="margin:0">Fine for display pieces, standard for most parts, draft for big, quick prototypes.</p></div>
      <div class="panel" data-reveal><span class="tag">Infill</span><h3 style="margin:0.6rem 0">${c.infillLevels[0]}–100%</h3><p class="muted" style="margin:0">${c.infillPatterns.map((p) => p.name).join(", ")}. 20% suits most parts. Go higher for load.</p></div>
      <div class="panel" data-reveal><span class="tag">Build volume</span><h3 style="margin:0.6rem 0">${c.buildVolume.x} × ${c.buildVolume.y} × ${c.buildVolume.z} mm</h3><p class="muted" style="margin:0">Bigger than that? Send it as a custom request and we'll look at splitting it.</p></div>
    </div>`);
}

// ---------- cart + checkout ----------

async function cartView() {
  title("Cart");
  if (!cart.items.length) {
    return page(html`<div class="page-head"><h1>Cart</h1></div><div class="empty"><h3>Your cart is empty</h3><p>Price a file or pick a part from the catalog.</p><div class="row"><a class="btn primary" href="/print">Price my file</a><a class="btn" href="/catalog">Browse catalog</a></div></div>`);
  }
  loading();
  let priced;
  try { priced = await api("/cart/price", { method: "POST", body: { items: cart.items } }); }
  catch (e) {
    if (e.status === 401) return page(html`<div class="page-head"><h1>Cart</h1></div><div class="empty"><h3>Sign in to see your cart</h3><p>Your cart has a file you uploaded, so we need to know it's you.</p><a class="btn primary" href="/login?next=/cart">Sign in</a></div>`);
    return page(html`<div class="page-head"><h1>Cart</h1></div><div class="empty"><h3>We couldn't price your cart</h3><p>${e.message}</p><button class="btn" id="clear">Clear cart</button></div>`), document.getElementById("clear").addEventListener("click", () => { cart.clear(); route(); });
  }
  page(html`
    <div class="page-head"><div><div class="eyebrow"><span class="tag">${priced.lines.length} ${priced.lines.length === 1 ? "line" : "lines"}</span></div><h1>Cart</h1></div></div>
    <div class="two">
      <div class="panel">${priced.lines.map((l, i) => html`<div class="item">
        <div class="grow"><b>${l.name}</b>
          <div class="meta">${l.kind === "file" ? "Digital download" : settingsLine(l.settings)}</div>
          <div class="meta">${l.kind === "file" ? "" : html`${l.qty} × ${money(l.unitCents)}${l.setupCents ? html` + ${money(l.setupCents)} setup` : ""}`}</div>
        </div>
        <div class="right"><div class="amt">${money(l.lineCents)}</div><button class="btn ghost small" data-rm="${i}">Remove</button></div>
      </div>`)}</div>
      <aside class="panel ticks hot stack">
        <span class="tag">Summary</span>
        <div class="lines">
          <div><span>Subtotal</span><span>${money(priced.subtotalCents)}</span></div>
          <div><span>${priced.hasPhysical ? "Shipping (standard)" : "Delivery"}</span><span>${priced.hasPhysical ? (priced.shipping.cents ? money(priced.shipping.cents) : "Free") : "Digital"}</span></div>
          <hr><div><span>Estimated total</span><span><b>${money(priced.totalCents)}</b></span></div>
        </div>
        ${priced.hasPhysical && priced.shipping.cents ? html`<p class="tag">Free standard shipping over ${money(cfg().shipping.freeStandardOverCents)}</p>` : ""}
        <a class="btn primary block" href="/checkout">Checkout <span class="arrow">→</span></a>
      </aside>
    </div>`);
  app.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => {
    cart.items.splice(priced.lines[+b.dataset.rm].src, 1);
    cart.save();
    route();
  }));
}

function addressFields() {
  return html`
    <label class="field"><span>Full name</span><input type="text" name="name" autocomplete="name" value="${state.user?.name || ""}" required></label>
    <label class="field"><span>Street address</span><input type="text" name="line1" autocomplete="address-line1" required></label>
    <label class="field"><span>Apartment, suite (optional)</span><input type="text" name="line2" autocomplete="address-line2"></label>
    <div class="form-2">
      <label class="field"><span>City</span><input type="text" name="city" autocomplete="address-level2" required></label>
      <label class="field"><span>State / region</span><input type="text" name="region" autocomplete="address-level1" required></label>
    </div>
    <div class="form-2">
      <label class="field"><span>Postal code</span><input type="text" name="postal" autocomplete="postal-code" required></label>
      <label class="field"><span>Phone (optional)</span><input type="text" name="phone" autocomplete="tel"></label>
    </div>`;
}
const shipChoices = (selected) => html`<div class="seg tall">${cfg().shipping.methods.map((m) => html`<label><input type="radio" name="shipMethod" value="${m.id}" ${m.id === selected ? raw("checked") : ""}><span>${m.name} · ${m.cents ? money(m.cents) : "Free"}<small>${m.eta}</small></span></label>`)}</div>`;
const readAddress = (d) => ({ name: d.name, line1: d.line1, line2: d.line2, city: d.city, region: d.region, postal: d.postal, phone: d.phone });

async function checkout() {
  title("Checkout");
  if (!cart.items.length) return go("/cart", true);
  if (needLogin()) return;
  loading();
  let method = "standard", priced;
  const price = async () => { priced = await api("/cart/price", { method: "POST", body: { items: cart.items, shipMethod: method } }); };
  try { await price(); } catch (e) { toast(e.message, "err"); return go("/cart", true); }
  page(html`
    <div class="page-head"><div><div class="eyebrow"><span class="tag">Last step</span></div><h1>Checkout</h1></div></div>
    <form class="two" id="co">
      <div class="stack">
        ${priced.hasPhysical ? html`
        <div class="panel form"><span class="tag">Delivery method</span>${shipChoices(method)}</div>
        <div class="panel form" id="addr"><span class="tag">Ship to</span>${addressFields()}</div>` : html`<div class="notice ok"><p>This order is digital. Your files appear under <b>Account → My files</b> once payment is confirmed.</p></div>`}
        <div class="panel form"><label class="field"><span>Order notes (optional)</span><textarea name="note" maxlength="1000" placeholder="Anything we should know: orientation, tolerances, a deadline…"></textarea></label></div>
      </div>
      <aside class="panel ticks hot stack">
        <span class="tag">Order summary</span>
        <div id="sum"></div>
        <div class="notice"><p><b>Payment:</b> placing the order reserves your spot in the queue. We'll contact you at <b>${state.user.email}</b> with payment details, and production starts once it's paid.</p></div>
        <p class="form-err" id="err" role="alert"></p>
        <button class="btn primary block">Place order <span class="arrow">→</span></button>
      </aside>
    </form>`);
  const form = document.getElementById("co");
  const paintSum = () => {
    document.getElementById("sum").innerHTML = html`
      ${priced.lines.map((l) => html`<div class="item"><div class="grow"><b>${l.name}</b><div class="meta">${l.kind === "file" ? "Digital download" : `${l.qty} × · ${settingsLine(l.settings)}`}</div></div><div class="amt">${money(l.lineCents)}</div></div>`)}
      <div class="lines" style="margin-top:1rem">
        <div><span>Subtotal</span><span>${money(priced.subtotalCents)}</span></div>
        <div><span>${priced.shipping.name}</span><span>${priced.shipping.cents ? money(priced.shipping.cents) : priced.hasPhysical ? "Free" : "—"}</span></div>
        <hr><div><span>Total</span><span><b>${money(priced.totalCents)}</b></span></div>
      </div>`;
  };
  paintSum();
  form.addEventListener("change", async (e) => {
    if (e.target.name !== "shipMethod") return;
    method = e.target.value;
    const addr = document.getElementById("addr");
    addr.classList.toggle("hide", method === "pickup");
    addr.querySelectorAll("[required], [data-req]").forEach((i) => { i.dataset.req = "1"; i.required = method !== "pickup"; });
    try { await price(); paintSum(); } catch (err) { toast(err.message, "err"); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const d = formData(form);
    busy(form.querySelector("button.primary"), async () => {
      document.getElementById("err").textContent = "";
      try {
        const o = await api("/orders", { method: "POST", body: { items: cart.items, shipMethod: method, address: readAddress(d), note: d.note } });
        cart.clear();
        go(`/account/orders/${o.number}?placed=1`);
      } catch (err) { document.getElementById("err").textContent = err.message; }
    });
  });
}

// ---------- order detail (account + guest tracking) ----------

function orderBody(o, { full }) {
  return html`
    <div class="panel ticks hot" style="margin-bottom:1.5rem">
      <div class="row" style="justify-content:space-between;margin-bottom:1.5rem">
        <div><span class="tag">Status</span><h2 style="margin-top:0.4rem">${o.statusLabel}</h2></div>
        ${payBadge(o.paymentStatus)}
      </div>
      ${pipeline(o, true)}
      ${o.trackingNumber ? html`<div class="notice ok" style="margin-top:1.5rem"><p>Shipped with <b>${o.carrierName}</b>, tracking <b class="mono">${o.trackingNumber}</b>. ${o.trackingUrl ? html`<a class="accent" href="${o.trackingUrl}" target="_blank" rel="noopener">Track the parcel →</a>` : ""}</p></div>` : ""}
    </div>
    <div class="two">
      <div class="stack">
        <div class="panel"><span class="tag">Items</span>
          ${o.items.map((i) => html`<div class="item"><div class="grow"><b>${i.name}</b><div class="meta">${i.kind === "file" ? "Digital download" : `Qty ${i.qty}${i.settings ? " · " + settingsLine(i.settings) : ""}`}</div></div>${full ? html`<div class="amt">${money(i.lineCents)}</div>` : ""}</div>`)}
          ${full && o.paymentStatus === "paid" && o.items.some((i) => i.kind === "file") ? html`<a class="btn small" href="/account/library" style="margin-top:1rem">Go to my files →</a>` : ""}
        </div>
        <div class="panel"><span class="tag">History</span><ol class="timeline" style="margin-top:1rem">${o.events.map((e) => html`<li><b>${e.note || e.label}</b><span>${dateTime(e.at)}</span></li>`)}</ol></div>
      </div>
      <div class="stack">
        ${full ? html`<div class="panel"><span class="tag">Totals</span><dl class="kv" style="margin-top:1rem">
          <dt>Subtotal</dt><dd class="mono">${money(o.subtotalCents)}</dd>
          <dt>Shipping</dt><dd class="mono">${o.digitalOnly ? "—" : o.shippingCents ? money(o.shippingCents) : "Free"}</dd>
          <dt><b>Total</b></dt><dd class="mono"><b>${money(o.totalCents)}</b></dd></dl></div>` : ""}
        ${full && o.shipTo ? html`<div class="panel"><span class="tag">${o.shipTo.pickup ? "Pickup" : "Ship to"}</span><p style="margin:0.8rem 0 0">${o.shipTo.name}${o.shipTo.pickup ? html`<br><span class="muted">Local pickup. We'll let you know when it's ready.</span>` : html`<br>${o.shipTo.line1}${o.shipTo.line2 ? html`<br>${o.shipTo.line2}` : ""}<br>${o.shipTo.city}, ${o.shipTo.region} ${o.shipTo.postal}`}</p></div>` : ""}
        <div class="panel"><span class="tag">Order</span><dl class="kv" style="margin-top:1rem"><dt>Number</dt><dd class="mono">${o.number}</dd><dt>Placed</dt><dd>${date(o.createdAt)}</dd><dt>Updated</dt><dd>${dateTime(o.updatedAt)}</dd></dl></div>
      </div>
    </div>`;
}

async function orderView({ number }) {
  if (needLogin()) return;
  title(`Order ${number}`);
  loading();
  let o;
  try { o = await api(`/orders/${encodeURIComponent(number)}`); } catch { return notFound(); }
  const placed = new URLSearchParams(location.search).has("placed");
  page(html`
    <p class="tag" style="margin-bottom:1.5rem"><a href="/account">Account</a> / Orders</p>
    ${placed ? html`<div class="notice ok" style="margin-bottom:1.5rem"><p><b>Order placed.</b> Keep this number handy: <b class="mono">${o.number}</b>. You can follow progress on this page.</p></div>` : ""}
    <div class="page-head"><div><div class="eyebrow"><span class="tag">Order</span></div><h1 class="mono" style="font-family:var(--mono)">${o.number}</h1></div></div>
    ${orderBody(o, { full: true })}`);
}

async function track() {
  title("Track order");
  const params = new URLSearchParams(location.search);
  page(html`
    <div class="page-head"><div><div class="eyebrow"><span class="tag">No sign-in needed</span></div><h1>Track an order</h1><p>Enter your order number and the email address you ordered with.</p></div></div>
    <form class="panel form" id="tf" style="max-width:640px">
      <div class="form-2">
        <label class="field"><span>Order number</span><input type="text" name="number" value="${params.get("number") || ""}" placeholder="LW-XXXXXXX" required autocomplete="off"></label>
        <label class="field"><span>Email</span><input type="email" name="email" value="${params.get("email") || ""}" required autocomplete="email"></label>
      </div>
      <p class="form-err" id="err" role="alert"></p>
      <div><button class="btn primary">Track order <span class="arrow">→</span></button></div>
    </form>
    <div id="result" style="margin-top:2rem"></div>`);
  const form = document.getElementById("tf");
  const run = () => busy(form.querySelector("button"), async () => {
    document.getElementById("err").textContent = "";
    try {
      const o = await api("/track", { method: "POST", body: formData(form) });
      document.getElementById("result").innerHTML = html`<h2 class="mono" style="font-family:var(--mono);margin-bottom:1.2rem">${o.number}</h2>${orderBody(o, { full: false })}`;
    } catch (e) { document.getElementById("result").innerHTML = ""; document.getElementById("err").textContent = e.message; }
  });
  form.addEventListener("submit", (e) => { e.preventDefault(); run(); });
  if (params.get("number") && params.get("email")) run();
}

// ---------- account ----------

function authView(mode) {
  return () => {
    title(mode === "login" ? "Sign in" : "Create account");
    const next = new URLSearchParams(location.search).get("next") || "/account";
    const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/account";
    if (state.user) return go(safeNext, true);
    const login = mode === "login";
    page(html`<div class="auth"><form class="panel ticks hot" id="af">
      <div><div class="eyebrow"><span class="tag">${login ? "Welcome back" : "New here"}</span></div><h1 style="font-size:2.2rem">${login ? "Sign in" : "Create account"}</h1></div>
      ${login ? "" : html`<label class="field"><span>Name</span><input type="text" name="name" autocomplete="name" required maxlength="80"></label>`}
      <label class="field"><span>Email</span><input type="email" name="email" autocomplete="email" required></label>
      <label class="field"><span>Password</span><input type="password" name="password" autocomplete="${login ? "current-password" : "new-password"}" required minlength="${login ? 1 : 10}">${login ? "" : html`<small>At least 10 characters.</small>`}</label>
      <p class="form-err" id="err" role="alert"></p>
      <button class="btn primary block">${login ? "Sign in" : "Create account"}</button>
      <p class="muted" style="margin:0;text-align:center">${login ? html`No account? <a class="accent" href="/register?next=${encodeURIComponent(safeNext)}">Create one</a>` : html`Have an account? <a class="accent" href="/login?next=${encodeURIComponent(safeNext)}">Sign in</a>`}</p>
    </form></div>`);
    const form = document.getElementById("af");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      busy(form.querySelector("button"), async () => {
        try {
          state.user = (await api(login ? "/auth/login" : "/auth/register", { method: "POST", body: formData(form) })).user;
          paintHeader();
          go(safeNext, true);
        } catch (err) { document.getElementById("err").textContent = err.message; }
      });
    });
  };
}

const TABS = [["orders", "Orders", "/account"], ["library", "My files", "/account/library"], ["requests", "Custom requests", "/account/requests"], ["uploads", "Uploads", "/account/uploads"]];
const reqBadge = (r) => {
  const map = { new: ["Sent", ""], reviewing: ["In review", "hot"], quoted: ["Quote ready", "warn"], accepted: ["Accepted", "ok"], in_progress: ["In progress", "hot"], delivered: ["Delivered", "ok"], declined: ["Declined", "err"] };
  const [label, cls] = map[r.status] || [r.status, ""];
  return html`<span class="badge ${cls}">${label}</span>`;
};

function account(tab) {
  return async () => {
    if (needLogin()) return;
    title("Account");
    loading();
    let body;
    if (tab === "orders") {
      const list = await api("/orders");
      body = list.length ? html`<div class="stack">${list.map((o) => html`<a class="panel ticks" href="/account/orders/${o.number}" style="display:grid;gap:1rem">
        <div class="row" style="justify-content:space-between"><div><b class="mono">${o.number}</b> <span class="muted">· ${date(o.createdAt)} · ${o.items.length} ${o.items.length === 1 ? "item" : "items"}</span></div><div class="row">${payBadge(o.paymentStatus)}<b class="mono">${money(o.totalCents)}</b></div></div>
        ${pipeline(o)}</a>`)}</div>`
        : html`<div class="empty"><h3>No orders yet</h3><p>When you place an order, you'll follow it here from queue to doorstep.</p><a class="btn primary" href="/print">Price my file</a></div>`;
    } else if (tab === "library") {
      const list = await api("/library");
      body = list.length ? html`<div class="table-wrap"><table><thead><tr><th>Design</th><th>Format</th><th class="num">Size</th><th>Purchased</th><th></th></tr></thead><tbody>
        ${list.map((f) => html`<tr><td><b>${f.name}</b><div class="muted">${f.category}</div></td><td class="mono">${f.file.ext.toUpperCase()}</td><td class="num">${bytes(f.file.size)}</td><td>${date(f.purchasedAt)}</td><td class="right"><a class="btn small primary" href="/api/files/${f.fileId}/download" download>Download</a></td></tr>`)}
        </tbody></table></div>`
        : html`<div class="empty"><h3>No files yet</h3><p>Design files you buy show up here once payment is confirmed.</p><a class="btn primary" href="/catalog">Browse files</a></div>`;
    } else if (tab === "requests") {
      const list = await api("/requests");
      body = list.length ? html`<div class="table-wrap"><table><thead><tr><th>Request</th><th>Type</th><th>Status</th><th class="num">Quote</th><th>Sent</th></tr></thead><tbody>
        ${list.map((r) => html`<tr class="click" data-href="/account/requests/${r.number}"><td><b>${r.title}</b><div class="muted mono">${r.number}</div></td><td>${r.kind === "print" ? "Print quote" : "Design"}</td><td>${reqBadge(r)}</td><td class="num">${money(r.quoteCents)}</td><td>${date(r.createdAt)}</td></tr>`)}
        </tbody></table></div>`
        : html`<div class="empty"><h3>No custom requests</h3><p>Need a part designed from scratch? Tell us about it.</p><a class="btn primary" href="/design">Start a request</a></div>`;
    } else {
      const list = await api("/uploads");
      body = list.length ? html`<div class="table-wrap"><table><thead><tr><th>File</th><th>Dimensions</th><th class="num">Size</th><th>Uploaded</th><th></th></tr></thead><tbody>
        ${list.map((f) => html`<tr><td><b>${f.name}</b></td><td class="mono">${f.metrics ? dims(f.metrics) : "—"}</td><td class="num">${bytes(f.size)}</td><td>${date(f.createdAt)}</td><td class="right">${f.metrics ? html`<a class="btn small" href="/print?file=${f.id}">Price it</a>` : html`<a class="btn small" href="/design?kind=print&file=${f.id}">Request quote</a>`}</td></tr>`)}
        </tbody></table></div>`
        : html`<div class="empty"><h3>No uploads yet</h3><p>Files you upload for quoting are kept here so you can re-order.</p><a class="btn primary" href="/print">Upload a file</a></div>`;
    }
    page(html`
      <div class="page-head"><div><div class="eyebrow"><span class="tag">Account</span></div><h1>${state.user.name}</h1><p>${state.user.email}</p></div><button class="btn" id="out">Sign out</button></div>
      <nav class="tabs" aria-label="Account sections">${TABS.map(([id, label, href]) => html`<a href="${href}" class="${id === tab ? "on" : ""}">${label}</a>`)}</nav>
      ${body}`);
    document.getElementById("out").addEventListener("click", async () => { await api("/auth/logout", { method: "POST" }); state.user = null; paintHeader(); go("/"); });
    app.querySelectorAll("tr[data-href]").forEach((tr) => tr.addEventListener("click", () => go(tr.dataset.href)));
  };
}

async function requestView({ number }) {
  if (needLogin()) return;
  title(`Request ${number}`);
  loading();
  let r;
  try { r = await api(`/requests/${encodeURIComponent(number)}`); } catch { return notFound(); }
  const refs = r.files.filter((f) => f.role === "reference");
  const deliverables = r.files.filter((f) => f.role === "deliverable");
  const paid = r.order?.paymentStatus === "paid";
  page(html`
    <p class="tag" style="margin-bottom:1.5rem"><a href="/account/requests">Account</a> / Custom requests</p>
    <div class="page-head"><div><div class="eyebrow"><span class="tag">${r.number} · ${r.kind === "print" ? "Print quote" : "Custom design"}</span></div><h1 style="font-size:2.2rem">${r.title}</h1></div>${reqBadge(r)}</div>
    <div class="two">
      <div class="stack">
        <div class="panel"><span class="tag">Your brief</span><p style="margin:1rem 0 0;white-space:pre-wrap">${r.description}</p>
          ${r.budget ? html`<p class="muted" style="margin:1rem 0 0">Budget: ${r.budget}</p>` : ""}</div>
        ${refs.length ? html`<div class="panel"><span class="tag">Attachments</span>${refs.map((f) => html`<div class="item"><div class="grow"><b>${f.name}</b><div class="meta">${bytes(f.size)}</div></div><a class="btn ghost small" href="/api/files/${f.id}/download" download>Download</a></div>`)}</div>` : ""}
        ${deliverables.length ? html`<div class="panel ticks hot"><span class="tag">Your finished files</span>
          ${paid ? deliverables.map((f) => html`<div class="item"><div class="grow"><b>${f.name}</b><div class="meta">${bytes(f.size)}</div></div><a class="btn small primary" href="/api/files/${f.id}/download" download>Download</a></div>`) : html`<p class="muted" style="margin:1rem 0 0">Your files are ready and unlock as soon as the order is paid.</p>`}</div>` : ""}
      </div>
      <div class="stack" id="side"></div>
    </div>`);
  const side = document.getElementById("side");
  if (r.status === "quoted") {
    side.innerHTML = html`<form class="panel ticks hot form" id="acc">
      <span class="tag">Our quote</span>
      <div class="ticket" style="position:static"><div class="total"><span class="muted">Fixed price</span><b>${money(r.quoteCents)}</b></div></div>
      ${r.quoteNote ? html`<p style="margin:0;white-space:pre-wrap">${r.quoteNote}</p>` : ""}
      ${r.physical ? html`<span class="tag">Delivery method</span>${shipChoices("standard")}<div class="form" id="addr">${addressFields()}</div>` : html`<p class="muted" style="margin:0">Delivered as a design file to this page.</p>`}
      <p class="form-err" id="err" role="alert"></p>
      <button class="btn primary block">Accept quote and place order</button>
      <button type="button" class="btn ghost block danger" id="dec">Decline</button>
    </form>`;
    const form = document.getElementById("acc");
    form.addEventListener("change", (e) => {
      if (e.target.name !== "shipMethod") return;
      const addr = document.getElementById("addr");
      addr.classList.toggle("hide", e.target.value === "pickup");
      addr.querySelectorAll("[required], [data-req]").forEach((i) => { i.dataset.req = "1"; i.required = e.target.value !== "pickup"; });
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const d = formData(form);
      busy(form.querySelector("button.primary"), async () => {
        try {
          const out = await api(`/requests/${r.number}/accept`, { method: "POST", body: { shipMethod: d.shipMethod, address: readAddress(d) } });
          go(`/account/orders/${out.order.number}?placed=1`);
        } catch (err) { document.getElementById("err").textContent = err.message; }
      });
    });
    document.getElementById("dec").addEventListener("click", (e) => busy(e.currentTarget, async () => { await api(`/requests/${r.number}/decline`, { method: "POST" }); toast("Quote declined."); route(); }));
  } else {
    const text = { new: "We've got your brief. A person will review it and post a fixed-price quote here.", reviewing: "We're working out the quote now.", accepted: "Quote accepted. We're on it.", in_progress: "Design work is under way.", delivered: "This request is complete.", declined: "You declined this quote. Send a new request any time." }[r.status];
    side.innerHTML = html`<div class="panel"><span class="tag">Where things stand</span><p style="margin:1rem 0 0">${text}</p>
      ${r.quoteCents ? html`<dl class="kv" style="margin-top:1rem"><dt>Quote</dt><dd class="mono">${money(r.quoteCents)}</dd></dl>` : ""}
      ${r.order ? html`<a class="btn small" style="margin-top:1rem" href="/account/orders/${r.order.number}">View order ${r.order.number} →</a>` : ""}</div>`;
  }
}

function notFound() {
  title("Not found");
  page(html`<div class="empty"><span class="tag">Error 404</span><h3>This page is off the build plate</h3><p>The link may be old, or the part was retired.</p><a class="btn primary" href="/">Back to home</a></div>`);
}

// ---------- router ----------

const routes = [
  [/^\/$/, home],
  [/^\/catalog$/, catalog],
  [/^\/catalog\/(?<slug>[\w-]+)$/, product],
  [/^\/print$/, printMyFile],
  [/^\/design$/, design],
  [/^\/materials$/, materials],
  [/^\/cart$/, cartView],
  [/^\/checkout$/, checkout],
  [/^\/track$/, track],
  [/^\/login$/, authView("login")],
  [/^\/register$/, authView("register")],
  [/^\/account$/, account("orders")],
  [/^\/account\/library$/, account("library")],
  [/^\/account\/requests$/, account("requests")],
  [/^\/account\/uploads$/, account("uploads")],
  [/^\/account\/orders\/(?<number>[\w-]+)$/, orderView],
  [/^\/account\/requests\/(?<number>[\w-]+)$/, requestView],
];

let routeSeq = 0;
async function route() {
  const mine = ++routeSeq;
  viewer.unmountAll();
  document.getElementById("nav").classList.remove("open");
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const hit = routes.map(([re, fn]) => [re.exec(path), fn]).find(([m]) => m);
  try {
    if (hit) await hit[1](hit[0].groups || {});
    else notFound();
  } catch (e) {
    if (mine !== routeSeq) return;
    page(html`<div class="empty"><h3>That didn't load</h3><p>${e.message}</p><button class="btn" id="retry">Try again</button></div>`);
    document.getElementById("retry").addEventListener("click", route);
  }
  if (mine !== routeSeq) return;
  paintHeader();
  reveal(app);
  window.scrollTo(0, 0);
}

document.getElementById("brand").innerHTML = html`${LOGO}<span>Layerwright</span>`;
document.getElementById("brand-foot").innerHTML = html`${LOGO}<span>Layerwright</span>`;
document.getElementById("year").textContent = new Date().getFullYear();

Promise.all([api("/config"), api("/me")]).then(([config, me]) => {
  state.config = config;
  state.user = me.user;
  route();
}).catch((e) => page(html`<div class="empty"><h3>We can't reach the shop right now</h3><p>${e.message}</p></div>`));
