// Layerwright back office: dashboard, order board, shipping, catalog, custom
// requests and the file library. Staff accounts only.
import { api, html, raw, money, bytes, date, dateTime, toast, busy, formData, LOGO } from "./lib.js";

const root = document.getElementById("root");
const state = { user: null, config: null, stats: null };
let main;

const go = (path) => { history.pushState(null, "", path); route(); };
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href]");
  if (!a || e.button || e.metaKey || e.ctrlKey || a.target || a.hasAttribute("download")) return;
  const url = new URL(a.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/admin")) return;
  e.preventDefault();
  go(url.pathname + url.search);
});
window.addEventListener("popstate", route);

const payBadge = (s) => html`<span class="badge ${s === "paid" ? "ok" : s === "refunded" ? "err" : "warn"}">${s}</span>`;
const material = (id) => state.config.materials.find((m) => m.id === id);
const settingsLine = (s) => {
  if (!s) return "";
  const parts = [material(s.material)?.name, s.color];
  if (s.layerHeight) parts.push(`${s.layerHeight} mm`, `${s.infill}% ${s.pattern}`, `${s.walls} walls`, `supports: ${s.supports}`, `finish: ${s.finish}`, s.leadTime === "rush" ? "RUSH" : null);
  return parts.filter(Boolean).join(" · ");
};
const head = (title, tag, extra = "") => html`<div class="page-head"><div><div class="eyebrow"><span class="tag">${tag}</span></div><h1>${title}</h1></div>${extra}</div>`;

// ---------- sign-in gate ----------

function signIn(message = "") {
  root.innerHTML = html`<div class="wrap auth" style="padding-top:12vh"><form class="panel ticks hot" id="f">
    <a class="brand" href="/">${LOGO}<span>Layerwright</span></a>
    <div><div class="eyebrow"><span class="tag">Staff only</span></div><h1 style="font-size:2.2rem">Shop floor</h1></div>
    <label class="field"><span>Email</span><input type="email" name="email" autocomplete="username" required></label>
    <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
    <p class="form-err" id="err" role="alert">${message}</p>
    <button class="btn primary block">Sign in</button>
  </form></div>`;
  const f = document.getElementById("f");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    busy(f.querySelector("button"), async () => {
      try {
        const { user } = await api("/auth/login", { method: "POST", body: formData(f) });
        if (user.role !== "admin") { await api("/auth/logout", { method: "POST" }); throw new Error("That account isn't a staff account."); }
        state.user = user;
        shell();
        route();
      } catch (err) { document.getElementById("err").textContent = err.message; }
    });
  });
}

const NAV = [["", "Dashboard"], ["orders", "Orders"], ["products", "Catalog"], ["requests", "Requests"], ["files", "Files"]];

function shell() {
  root.innerHTML = html`<div class="admin">
    <aside class="side no-print">
      <a class="brand" href="/admin">${LOGO}<span>Layerwright</span></a>
      ${NAV.map(([p, label]) => html`<a class="nav-item" data-nav="${p}" href="/admin${p ? "/" + p : ""}"><span>${label}</span><span class="count hide" data-count="${p}"></span></a>`)}
      <div class="foot"><span>${state.user.name}</span><a href="/" class="accent">View storefront</a><button class="btn small" id="out">Sign out</button></div>
    </aside>
    <div class="admin-main" id="main"></div></div>`;
  main = document.getElementById("main");
  document.getElementById("out").addEventListener("click", async () => { await api("/auth/logout", { method: "POST" }); location.href = "/admin"; });
}

async function refreshCounts() {
  state.stats = await api("/admin/stats");
  const counts = { orders: state.stats.awaitingPayment, requests: state.stats.openRequests };
  document.querySelectorAll("[data-count]").forEach((el) => {
    const n = counts[el.dataset.count];
    el.textContent = n || "";
    el.classList.toggle("hide", !n);
  });
}

// ---------- dashboard ----------

async function dashboard() {
  await refreshCounts();
  const s = state.stats;
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    days.push(s.days.find((x) => x.day === d) || { day: d, orders: 0, cents: 0 });
  }
  const peak = Math.max(1, ...days.map((d) => d.cents));
  main.innerHTML = html`
    ${head("Dashboard", "Shop floor")}
    <div class="kpis">
      <div class="kpi"><span class="tag">Revenue collected</span><b>${money(s.paidCents)}</b></div>
      <div class="kpi"><span class="tag">Awaiting payment</span><b>${money(s.outstandingCents)}</b></div>
      <div class="kpi"><span class="tag">In production</span><b>${s.inProduction}</b></div>
      <div class="kpi"><span class="tag">Open requests</span><b>${s.openRequests}</b></div>
      <div class="kpi"><span class="tag">Customers</span><b>${s.customers}</b></div>
    </div>
    <div class="two">
      <div class="panel"><span class="tag">Order value, last 14 days</span>
        <div class="bars" role="img" aria-label="Order value per day for the last 14 days">${days.map((d) => html`<div class="${d.cents ? "" : "zero"}" title="${d.day}: ${money(d.cents)} across ${d.orders} orders"><i style="height:${Math.max(1.5, (d.cents / peak) * 100)}%"></i><span>${d.day.slice(8)}</span></div>`)}</div>
      </div>
      <div class="panel"><span class="tag">Pipeline</span>
        <dl class="kv" style="margin-top:1rem">${state.config.statuses.map((k) => html`<dt>${state.config.statusLabels[k]}</dt><dd class="mono">${s.byStatus[k] || 0}</dd>`)}</dl>
        <a class="btn small" href="/admin/orders" style="margin-top:1.2rem">Open order board →</a>
      </div>
    </div>`;
}

// ---------- orders ----------

async function orders() {
  const view = new URLSearchParams(location.search).get("view") || "board";
  const list = await api("/admin/orders");
  const cfg = state.config;
  const card = (o) => html`<a class="job ${o.paymentStatus === "unpaid" ? "unpaid" : ""}" href="/admin/orders/${o.number}">
    <b>${o.number}</b><small>${o.customer.name}</small><small>${o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</small>
    <div class="foot"><span>${money(o.totalCents)}</span><span>${o.paymentStatus === "paid" ? "PAID" : o.paymentStatus.toUpperCase()}</span></div></a>`;
  main.innerHTML = html`
    ${head("Orders", `${list.length} total`, html`<div class="filters"><a class="chip ${view === "board" ? "on" : ""}" href="/admin/orders">Board</a><a class="chip ${view === "list" ? "on" : ""}" href="/admin/orders?view=list">List</a></div>`)}
    ${!list.length ? html`<div class="empty"><h3>No orders yet</h3><p>Orders appear here the moment a customer checks out.</p></div>`
      : view === "board" ? html`<div class="board">${cfg.statuses.map((st) => {
        const col = list.filter((o) => o.status === st);
        return html`<div class="col"><div class="col-head"><span class="tag">${cfg.statusLabels[st]}</span><span class="tag">${col.length}</span></div><div class="col-body">${col.slice(0, 40).map(card)}</div></div>`;
      })}</div>`
        : html`<div class="table-wrap"><table><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th>Payment</th><th class="num">Total</th><th>Placed</th></tr></thead><tbody>
          ${list.map((o) => html`<tr class="click" data-href="/admin/orders/${o.number}"><td class="mono"><b>${o.number}</b></td><td>${o.customer.name}<div class="muted">${o.email}</div></td><td><span class="badge hot">${o.statusLabel}</span></td><td>${payBadge(o.paymentStatus)}</td><td class="num">${money(o.totalCents)}</td><td>${date(o.createdAt)}</td></tr>`)}
        </tbody></table></div>`}`;
  main.querySelectorAll("tr[data-href]").forEach((tr) => tr.addEventListener("click", () => go(tr.dataset.href)));
}

async function orderDetail(number) {
  const o = await api(`/admin/orders/${encodeURIComponent(number)}`);
  const cfg = state.config;
  const flow = o.digitalOnly ? ["received", "delivered"] : cfg.statuses.filter((s) => o.shipMethod !== "pickup" || s !== "shipped");
  const at = flow.indexOf(o.status);
  const next = o.status === "cancelled" ? null : flow[at + 1];
  const needsTracking = next === "shipped";
  main.innerHTML = html`
    <p class="tag no-print" style="margin-bottom:1.2rem"><a href="/admin/orders">Orders</a> / ${o.number}</p>
    ${head(o.number, `${o.customer.name} · ${o.email}`, html`<div class="row no-print">${payBadge(o.paymentStatus)}<span class="badge hot">${o.statusLabel}</span><button class="btn small" id="slip">Print packing slip</button></div>`)}
    ${o.status !== "cancelled" ? html`<div class="panel no-print" style="margin-bottom:1.5rem"><ol class="pipe big">${flow.map((s, i) => html`<li class="${i <= at ? "done" : ""} ${i === at ? "now" : ""}">${cfg.statusLabels[s]}</li>`)}</ol></div>` : ""}
    <div class="two">
      <div class="stack">
        <div class="panel"><span class="tag">Job sheet</span>
          ${o.items.map((i) => html`<div class="item"><div class="grow"><b>${i.qty} × ${i.name}</b><div class="meta">${i.kind === "file" ? "Digital download, released on payment" : settingsLine(i.settings) || "Custom job"}</div></div>
            <div class="right"><div class="amt">${money(i.lineCents)}</div>${i.fileId && i.kind !== "file" ? html`<a class="btn ghost small no-print" href="/api/files/${i.fileId}/download" download>Get model</a>` : ""}</div></div>`)}
          <div class="lines" style="margin-top:1rem"><div><span>Subtotal</span><span>${money(o.subtotalCents)}</span></div><div><span>Shipping · ${o.shipMethod}</span><span>${money(o.shippingCents)}</span></div><hr><div><span>Total</span><span><b>${money(o.totalCents)}</b></span></div></div>
        </div>
        ${o.customerNote ? html`<div class="panel"><span class="tag">Customer note</span><p style="margin:0.8rem 0 0;white-space:pre-wrap">${o.customerNote}</p></div>` : ""}
        <div class="panel"><span class="tag">${o.shipTo?.pickup ? "Local pickup" : o.shipTo ? "Ship to" : "Delivery"}</span>
          <p style="margin:0.8rem 0 0">${o.shipTo ? html`${o.shipTo.name}${o.shipTo.pickup ? "" : html`<br>${o.shipTo.line1}${o.shipTo.line2 ? html`<br>${o.shipTo.line2}` : ""}<br>${o.shipTo.city}, ${o.shipTo.region} ${o.shipTo.postal}<br>${o.shipTo.country}${o.shipTo.phone ? html`<br>${o.shipTo.phone}` : ""}`}` : "Digital only. Nothing to ship."}</p>
          ${o.trackingNumber ? html`<p class="mono" style="margin:0.8rem 0 0">${o.carrierName} · ${o.trackingNumber}</p>` : ""}
        </div>
        <div class="panel no-print"><span class="tag">History</span><ol class="timeline" style="margin-top:1rem">${o.events.map((e) => html`<li><b>${e.note || e.label}</b><span>${e.label} · ${dateTime(e.at)}</span></li>`)}</ol></div>
      </div>
      <div class="stack no-print">
        <div class="panel ticks hot form"><span class="tag">Payment</span>
          ${o.paymentStatus === "unpaid" ? html`<p class="muted" style="margin:0">Collect ${money(o.totalCents)}, then record it here. Paid file orders are released to the customer automatically.</p><button class="btn primary block" data-pay="paid">Mark as paid</button>`
            : o.paymentStatus === "paid" ? html`<p class="muted" style="margin:0">Paid in full.</p><button class="btn small danger" data-pay="refunded">Record refund</button>`
              : html`<p class="muted" style="margin:0">Refunded.</p>`}
        </div>
        ${next ? html`<form class="panel form" id="adv"><span class="tag">Next step</span>
          ${needsTracking ? html`
            <label class="field"><span>Carrier</span><select name="carrier">${Object.entries(cfg.carriers).map(([k, v]) => html`<option value="${k}" ${k === o.carrier ? raw("selected") : ""}>${v}</option>`)}</select></label>
            <label class="field"><span>Tracking number</span><input type="text" name="trackingNumber" value="${o.trackingNumber || ""}" required pattern="[A-Za-z0-9 \\-]+"></label>` : ""}
          <label class="field"><span>Note for the customer (optional)</span><input type="text" name="note" maxlength="500"></label>
          <button class="btn primary block">Move to ${cfg.statusLabels[next]} →</button></form>` : ""}
        <form class="panel form" id="manual"><span class="tag">Set status manually</span>
          <select name="status">${[...cfg.statuses, "cancelled"].map((s) => html`<option value="${s}" ${s === o.status ? raw("selected") : ""}>${cfg.statusLabels[s]}</option>`)}</select>
          <button class="btn small">Update status</button></form>
        ${o.shipTo && !o.shipTo.pickup && !needsTracking ? html`<form class="panel form" id="trk"><span class="tag">Tracking</span>
          <select name="carrier">${Object.entries(cfg.carriers).map(([k, v]) => html`<option value="${k}" ${k === o.carrier ? raw("selected") : ""}>${v}</option>`)}</select>
          <input type="text" name="trackingNumber" value="${o.trackingNumber || ""}" placeholder="Tracking number" aria-label="Tracking number">
          <button class="btn small">Save tracking</button></form>` : ""}
      </div>
    </div>`;
  const patch = (btn, body, done) => busy(btn, async () => { await api(`/admin/orders/${o.number}`, { method: "PATCH", body }); toast(done); refreshCounts(); orderDetail(number); });
  document.getElementById("slip").addEventListener("click", () => window.print());
  main.querySelectorAll("[data-pay]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.pay === "refunded" && !confirm("Record this order as refunded?")) return;
    patch(b, { paymentStatus: b.dataset.pay }, b.dataset.pay === "paid" ? "Payment recorded." : "Refund recorded.");
  }));
  document.getElementById("adv")?.addEventListener("submit", (e) => { e.preventDefault(); patch(e.target.querySelector("button"), { ...formData(e.target), status: next }, `Moved to ${cfg.statusLabels[next]}.`); });
  document.getElementById("manual").addEventListener("submit", (e) => {
    e.preventDefault();
    const { status } = formData(e.target);
    if (status === "cancelled" && !confirm("Cancel this order?")) return;
    patch(e.target.querySelector("button"), { status }, "Status updated.");
  });
  document.getElementById("trk")?.addEventListener("submit", (e) => { e.preventDefault(); patch(e.target.querySelector("button"), formData(e.target), "Tracking saved."); });
}

// ---------- catalog ----------

async function products() {
  const list = await api("/admin/products");
  main.innerHTML = html`
    ${head("Catalog", `${list.length} parts`, html`<a class="btn primary" href="/admin/products/new">Add a part</a>`)}
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Part</th><th>Category</th><th class="num">File</th><th class="num">Print</th><th class="num">Sold</th><th>Status</th></tr></thead><tbody>
      ${list.map((p) => html`<tr class="click" data-href="/admin/products/${p.id}"><td><b>${p.name}</b><div class="muted mono">${p.slug}</div></td><td>${p.category}</td><td class="num">${money(p.filePriceCents)}</td><td class="num">${money(p.printPriceCents)}</td><td class="num">${p.sold}</td><td><span class="badge ${p.active ? "ok" : ""}">${p.active ? "Live" : "Hidden"}</span></td></tr>`)}
    </tbody></table></div>` : html`<div class="empty"><h3>No parts yet</h3><p>Add your first part to open the shop.</p></div>`}`;
  main.querySelectorAll("tr[data-href]").forEach((tr) => tr.addEventListener("click", () => go(tr.dataset.href)));
}

async function productForm(id) {
  const p = id === "new" ? null : (await api("/admin/products")).find((x) => x.id === Number(id));
  if (id !== "new" && !p) return missing();
  const dollars = (c) => (c == null ? "" : (c / 100).toFixed(2));
  main.innerHTML = html`
    <p class="tag" style="margin-bottom:1.2rem"><a href="/admin/products">Catalog</a> / ${p ? p.name : "New part"}</p>
    ${head(p ? p.name : "Add a part", p ? "Edit part" : "New part", p ? html`<a class="btn small" href="/catalog/${p.slug}" target="_blank">View in shop ↗</a>` : "")}
    <form class="two" id="pf">
      <div class="panel form">
        <label class="field"><span>Name</span><input type="text" name="name" value="${p?.name || ""}" required maxlength="80"></label>
        <label class="field"><span>One-line summary</span><input type="text" name="tagline" value="${p?.tagline || ""}" maxlength="140"></label>
        <label class="field"><span>Description</span><textarea name="description" maxlength="3000">${p?.description || ""}</textarea></label>
        <label class="field"><span>Category</span><input type="text" name="category" value="${p?.category || ""}" maxlength="40" placeholder="Mechanical"></label>
      </div>
      <div class="stack">
        <div class="panel form"><span class="tag">Pricing (USD)</span>
          <div class="form-2">
            <label class="field"><span>File price</span><input type="number" name="filePrice" value="${dollars(p?.filePriceCents)}" min="0" step="0.01" placeholder="Not sold"><small>Blank = not sold as a file</small></label>
            <label class="field"><span>Print price (PLA)</span><input type="number" name="printPrice" value="${dollars(p?.printPriceCents)}" min="0" step="0.01" placeholder="Not sold"><small>Other materials scale from this</small></label>
          </div>
        </div>
        <div class="panel form"><span class="tag">Files</span>
          <label class="field"><span>Model file ${p?.fileFormat ? html`(current: ${p.fileFormat.toUpperCase()}${p.metrics ? html`, ${p.metrics.size.join(" × ")} mm` : ""})` : ""}</span><input type="file" name="model" accept=".stl,.3mf,.obj,.step,.stp"><small>STL files get an automatic reduced-detail shop preview. The full file is only released to buyers.</small></label>
          <label class="field"><span>Photo (optional${p?.hasImage ? ", one is set" : ""})</span><input type="file" name="image" accept=".png,.jpg,.jpeg,.webp"></label>
          ${p?.modelFileId ? html`<a class="btn ghost small" href="/api/files/${p.modelFileId}/download" download>Download current model</a>` : ""}
        </div>
        <div class="panel form">
          <label class="check"><input type="checkbox" name="activeBox" ${!p || p.active ? raw("checked") : ""}><span>Live in the shop</span></label>
          <p class="form-err" id="err" role="alert"></p>
          <button class="btn primary block">${p ? "Save changes" : "Add part"}</button>
        </div>
      </div>
    </form>`;
  const f = document.getElementById("pf");
  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    fd.set("active", fd.has("activeBox") ? "1" : "0");
    fd.delete("activeBox");
    for (const k of ["model", "image"]) if (!fd.get(k)?.size) fd.delete(k);
    busy(f.querySelector("button.primary"), async () => {
      try {
        await api(p ? `/admin/products/${p.id}` : "/admin/products", { method: p ? "PATCH" : "POST", form: fd });
        toast(p ? "Part saved." : "Part added to the catalog.");
        go("/admin/products");
      } catch (err) { document.getElementById("err").textContent = err.message; }
    });
  });
}

// ---------- custom requests ----------

const REQ = { new: "New", reviewing: "Reviewing", quoted: "Quoted", accepted: "Accepted", in_progress: "In progress", delivered: "Delivered", declined: "Declined" };
const reqBadge = (s) => html`<span class="badge ${{ new: "warn", reviewing: "hot", quoted: "", accepted: "ok", in_progress: "hot", delivered: "ok", declined: "err" }[s]}">${REQ[s]}</span>`;

async function requests() {
  const list = await api("/admin/requests");
  main.innerHTML = html`
    ${head("Custom requests", `${list.filter((r) => ["new", "reviewing"].includes(r.status)).length} need a quote`)}
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Request</th><th>Customer</th><th>Type</th><th>Status</th><th class="num">Quote</th><th>Received</th></tr></thead><tbody>
      ${list.map((r) => html`<tr class="click" data-href="/admin/requests/${r.number}"><td><b>${r.title}</b><div class="muted mono">${r.number}</div></td><td>${r.customer.name}</td><td>${r.kind === "print" ? "Print quote" : "Design"}${r.wantsPrint && r.kind !== "print" ? " + print" : ""}</td><td>${reqBadge(r.status)}</td><td class="num">${money(r.quoteCents)}</td><td>${date(r.createdAt)}</td></tr>`)}
    </tbody></table></div>` : html`<div class="empty"><h3>No requests yet</h3><p>Custom design briefs and manual print quotes land here.</p></div>`}`;
  main.querySelectorAll("tr[data-href]").forEach((tr) => tr.addEventListener("click", () => go(tr.dataset.href)));
}

async function requestDetail(number) {
  const r = await api(`/admin/requests/${encodeURIComponent(number)}`);
  const refs = r.files.filter((f) => f.role === "reference"), outs = r.files.filter((f) => f.role === "deliverable");
  main.innerHTML = html`
    <p class="tag" style="margin-bottom:1.2rem"><a href="/admin/requests">Requests</a> / ${r.number}</p>
    ${head(r.title, `${r.number} · ${r.customer.name} · ${r.customer.email}`, reqBadge(r.status))}
    <div class="two">
      <div class="stack">
        <div class="panel"><span class="tag">Brief</span><p style="margin:0.8rem 0 0;white-space:pre-wrap">${r.description}</p>
          <dl class="kv" style="margin-top:1rem"><dt>Type</dt><dd>${r.kind === "print" ? "Manual print quote" : "Custom design"}</dd><dt>Wants a print shipped</dt><dd>${r.physical ? "Yes" : "No, file only"}</dd><dt>Budget</dt><dd>${r.budget || "Not given"}</dd></dl></div>
        <div class="panel"><span class="tag">Customer attachments</span>${refs.length ? refs.map((f) => html`<div class="item"><div class="grow"><b>${f.name}</b><div class="meta">${bytes(f.size)}</div></div><a class="btn small" href="/api/files/${f.id}/download" download>Download</a></div>`) : html`<p class="muted" style="margin:0.8rem 0 0">None attached.</p>`}</div>
        ${outs.length ? html`<div class="panel"><span class="tag">Delivered files</span>${outs.map((f) => html`<div class="item"><div class="grow"><b>${f.name}</b><div class="meta">${bytes(f.size)}</div></div><a class="btn ghost small" href="/api/files/${f.id}/download" download>Download</a></div>`)}</div>` : ""}
      </div>
      <div class="stack">
        ${r.order ? html`<div class="panel ticks hot"><span class="tag">Order</span><p style="margin:0.8rem 0">Accepted at ${money(r.quoteCents)}. ${r.order.paymentStatus === "paid" ? "Paid." : "Not yet paid."}</p><a class="btn small" href="/admin/orders/${r.order.number}">Open ${r.order.number} →</a></div>`
          : html`<form class="panel ticks hot form" id="qf"><span class="tag">${r.quoteCents ? "Revise quote" : "Send a quote"}</span>
            <label class="field"><span>Fixed price (USD)</span><input type="number" name="quote" min="1" step="0.01" required value="${r.quoteCents ? (r.quoteCents / 100).toFixed(2) : ""}"></label>
            <label class="field"><span>Note to customer</span><textarea name="quoteNote" maxlength="1500" placeholder="What's included, timeline, assumptions…">${r.quoteNote}</textarea></label>
            <button class="btn primary block">Send quote</button></form>`}
        <form class="panel form" id="sf"><span class="tag">Status</span>
          <select name="status">${Object.entries(REQ).map(([k, v]) => html`<option value="${k}" ${k === r.status ? raw("selected") : ""}>${v}</option>`)}</select>
          <button class="btn small">Update status</button></form>
        <form class="panel form" id="df"><span class="tag">Deliver the finished file</span>
          <input type="file" name="file" required accept=".stl,.3mf,.obj,.step,.stp,.pdf,.png,.jpg,.jpeg,.webp" aria-label="Deliverable file">
          <p class="muted" style="margin:0;font-size:0.88rem">The customer can download it once their order is paid.</p>
          <button class="btn small">Upload and mark delivered</button></form>
      </div>
    </div>`;
  const reload = (msg) => { toast(msg); refreshCounts(); requestDetail(number); };
  document.getElementById("qf")?.addEventListener("submit", (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => { await api(`/admin/requests/${r.number}`, { method: "PATCH", body: formData(e.target) }); reload("Quote sent to the customer's account."); }); });
  document.getElementById("sf").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => { await api(`/admin/requests/${r.number}`, { method: "PATCH", body: formData(e.target) }); reload("Status updated."); }); });
  document.getElementById("df").addEventListener("submit", (e) => { e.preventDefault(); busy(e.target.querySelector("button"), async () => { await api(`/admin/requests/${r.number}/deliverable`, { method: "POST", form: new FormData(e.target) }); reload("File delivered."); }); });
}

// ---------- files ----------

const KIND = { product_model: "Catalog model", product_image: "Catalog photo", customer_upload: "Customer upload", deliverable: "Deliverable" };

async function files() {
  const list = await api("/admin/files");
  const total = list.reduce((s, f) => s + f.size, 0);
  main.innerHTML = html`
    ${head("Files", `${list.length} files · ${bytes(total)}`)}
    <div class="table-wrap"><table><thead><tr><th>File</th><th>Kind</th><th>Owner</th><th>Dimensions</th><th class="num">Size</th><th>Added</th><th></th></tr></thead><tbody>
      ${list.map((f) => html`<tr><td><b>${f.name}</b></td><td>${KIND[f.kind] || f.kind}</td><td class="muted">${f.owner || "Shop"}</td><td class="mono">${f.metrics ? f.metrics.size.join(" × ") + " mm" : "—"}</td><td class="num">${bytes(f.size)}</td><td>${date(f.createdAt)}</td>
        <td class="right"><a class="btn ghost small" href="/api/files/${f.id}/download" download>Download</a><button class="btn ghost small danger" data-del="${f.id}">Delete</button></td></tr>`)}
    </tbody></table></div>`;
  main.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", () => {
    if (!confirm("Delete this file permanently?")) return;
    busy(b, async () => { await api(`/admin/files/${b.dataset.del}`, { method: "DELETE" }); toast("File deleted."); files(); });
  }));
}

const missing = () => { main.innerHTML = html`<div class="empty"><h3>Not found</h3><a class="btn" href="/admin">Back to dashboard</a></div>`; };

// ---------- router ----------

async function route() {
  if (!state.user) return;
  const parts = location.pathname.replace(/^\/admin\/?/, "").split("/").filter(Boolean);
  document.querySelectorAll("[data-nav]").forEach((a) => a.classList.toggle("on", a.dataset.nav === (parts[0] || "")));
  main.innerHTML = html`<div class="skeleton"></div>`;
  try {
    if (!parts.length) await dashboard();
    else if (parts[0] === "orders") await (parts[1] ? orderDetail(parts[1]) : orders());
    else if (parts[0] === "products") await (parts[1] ? productForm(parts[1]) : products());
    else if (parts[0] === "requests") await (parts[1] ? requestDetail(parts[1]) : requests());
    else if (parts[0] === "files") await files();
    else missing();
  } catch (e) {
    if (e.status === 401 || e.status === 403) { state.user = null; return signIn("Your session ended. Sign in again."); }
    main.innerHTML = html`<div class="empty"><h3>That didn't load</h3><p>${e.message}</p></div>`;
  }
  window.scrollTo(0, 0);
}

Promise.all([api("/config"), api("/me")]).then(([config, me]) => {
  state.config = config;
  if (me.user?.role !== "admin") return signIn(me.user ? "That account isn't a staff account." : "");
  state.user = me.user;
  shell();
  refreshCounts();
  route();
}).catch(() => signIn("Can't reach the server."));
