// Storefront and customer-account API.
import crypto from "node:crypto";
import express from "express";
import { BRAND, CARRIERS, ORDER_STATUS_LABELS, UPLOADS, publicConfig } from "./config.js";
import { all, get, run, tx } from "./db.js";
import { endSession, hashPassword, rateLimit, requireUser, startSession, verifyPassword } from "./auth.js";
import { UserError, fileRow, fileView, saveFile, sendStored, upload } from "./files.js";
import { fitsBuildVolume, priceCatalogPrint, quotePrint, shippingFor } from "./pricing.js";

export const shop = express.Router();

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export const newNumber = (prefix) => {
  const bytes = crypto.randomBytes(7);
  return `${prefix}-${[...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join("")}`;
};

// ---------- views ----------

export function productView(p) {
  const model = p.model_file_id ? fileRow(p.model_file_id) : null;
  return {
    slug: p.slug,
    name: p.name,
    tagline: p.tagline,
    description: p.description,
    category: p.category,
    filePriceCents: p.file_price_cents,
    printPriceCents: p.print_price_cents,
    hasPreview: !!p.preview_file_id,
    hasImage: !!p.image_file_id,
    fileFormat: model?.ext || null,
    metrics: model?.metrics || null,
    active: !!p.active,
  };
}

export function trackingUrl(carrier, number) {
  const c = CARRIERS[carrier];
  return c?.url && number ? c.url + encodeURIComponent(number) : null;
}

export function orderView(o, { full = true } = {}) {
  const items = all("SELECT * FROM order_items WHERE order_id = ? ORDER BY id", o.id);
  const events = all("SELECT status, note, created_at FROM order_events WHERE order_id = ? ORDER BY id", o.id);
  const view = {
    number: o.number,
    status: o.status,
    statusLabel: ORDER_STATUS_LABELS[o.status] || o.status,
    paymentStatus: o.payment_status,
    digitalOnly: !o.ship_to && o.ship_method === "digital",
    shipMethod: o.ship_method,
    carrier: o.carrier,
    carrierName: CARRIERS[o.carrier]?.name || null,
    trackingNumber: o.tracking_number,
    trackingUrl: trackingUrl(o.carrier, o.tracking_number),
    createdAt: o.created_at,
    updatedAt: o.updated_at,
    events: events.map((e) => ({ status: e.status, label: ORDER_STATUS_LABELS[e.status] || e.status, note: e.note, at: e.created_at })),
    items: items.map((i) => ({
      kind: i.kind,
      name: i.name,
      qty: i.qty,
      settings: i.settings ? JSON.parse(i.settings) : null,
      ...(full ? { unitCents: i.unit_cents, lineCents: i.line_cents, fileId: i.file_id } : {}),
    })),
  };
  if (full) {
    Object.assign(view, {
      email: o.email,
      subtotalCents: o.subtotal_cents,
      shippingCents: o.shipping_cents,
      totalCents: o.total_cents,
      shipTo: o.ship_to ? JSON.parse(o.ship_to) : null,
      customerNote: o.customer_note,
    });
  }
  return view;
}

export function requestView(r) {
  const files = all(
    "SELECT f.*, rf.role FROM request_files rf JOIN files f ON f.id = rf.file_id WHERE rf.request_id = ? ORDER BY f.id",
    r.id,
  );
  const order = get("SELECT number, payment_status, status FROM orders WHERE request_id = ?", r.id);
  return {
    number: r.number,
    kind: r.kind,
    title: r.title,
    description: r.description,
    budget: r.budget,
    wantsPrint: !!r.wants_print,
    physical: !!r.wants_print || r.kind === "print",
    status: r.status,
    quoteCents: r.quote_cents,
    quoteNote: r.quote_note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    order: order ? { number: order.number, paymentStatus: order.payment_status, status: order.status } : null,
    files: files.map((f) => ({ id: f.id, name: f.original_name, size: f.size, role: f.role, ext: f.ext })),
  };
}

// ---------- catalog ----------

shop.get("/config", (_req, res) => res.json(publicConfig()));

shop.get("/products", (_req, res) => {
  res.json(all("SELECT * FROM products WHERE active = 1 ORDER BY category, name").map(productView));
});

const activeProduct = (slug) => get("SELECT * FROM products WHERE slug = ? AND active = 1", String(slug));

shop.get("/products/:slug", (req, res) => {
  const p = activeProduct(req.params.slug);
  if (!p) return res.status(404).json({ error: "That part isn't in the catalog." });
  res.json(productView(p));
});

// Public preview mesh (decimated) and product photo. The sellable model itself
// is only reachable through /files/:id/download after purchase.
shop.get("/products/:slug/preview", (req, res) => {
  const p = activeProduct(req.params.slug);
  if (!p?.preview_file_id) return res.status(404).json({ error: "No preview." });
  sendStored(res, fileRow(p.preview_file_id), { inline: true });
});
shop.get("/products/:slug/image", (req, res) => {
  const p = activeProduct(req.params.slug);
  if (!p?.image_file_id) return res.status(404).json({ error: "No image." });
  sendStored(res, fileRow(p.image_file_id), { inline: true });
});

// ---------- accounts ----------

const authLimit = rateLimit(12, 10 * 60_000);
const userView = (u) => u && { id: u.id, email: u.email, name: u.name, role: u.role };

shop.get("/me", (req, res) => res.json({ user: userView(req.user) }));

shop.post("/auth/register", authLimit, (req, res) => {
  const email = str(req.body.email, 160).toLowerCase();
  const name = str(req.body.name, 80);
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Enter a valid email address.");
  if (!name) throw new UserError("Tell us your name.");
  if (password.length < 10 || password.length > 200) throw new UserError("Use a password of at least 10 characters.");
  if (get("SELECT 1 AS x FROM users WHERE email = ?", email)) throw new UserError("An account with that email already exists. Sign in instead.", 409);
  const info = run("INSERT INTO users (email, name, pass_hash) VALUES (?, ?, ?)", email, name, hashPassword(password));
  const id = Number(info.lastInsertRowid);
  startSession(res, id);
  res.json({ user: { id, email, name, role: "customer" } });
});

shop.post("/auth/login", authLimit, (req, res) => {
  const email = str(req.body.email, 160).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password.slice(0, 200) : "";
  const u = get("SELECT * FROM users WHERE email = ?", email);
  // Hash even when the account is missing so timing doesn't reveal it.
  const ok = verifyPassword(password, u?.pass_hash || "scrypt$00$00") && !!u;
  if (!ok) throw new UserError("That email and password don't match.", 401);
  startSession(res, u.id);
  res.json({ user: userView(u) });
});

shop.post("/auth/logout", (req, res) => {
  endSession(req, res);
  res.json({ ok: true });
});

// ---------- uploads and instant quote ----------

shop.post("/uploads", requireUser, upload.single("file"), (req, res) => {
  if (!req.file) throw new UserError("Choose a file to upload.");
  const recent = get("SELECT COUNT(*) AS n FROM files WHERE owner_id = ? AND created_at > datetime('now', '-1 hour')", req.user.id).n;
  if (recent >= 40 && req.user.role !== "admin") throw new UserError("Upload limit reached for this hour. Try again shortly.", 429);
  const { file } = saveFile({
    buffer: req.file.buffer,
    originalName: req.file.originalname,
    kind: "customer_upload",
    ownerId: req.user.id,
    allowed: [...UPLOADS.modelExt, ...UPLOADS.imageExt, ...UPLOADS.docExt],
  });
  res.json({ file: fileView(file), quotable: !!file.metrics, fits: file.metrics ? fitsBuildVolume(file.metrics.size) : null });
});

shop.get("/uploads", requireUser, (req, res) => {
  res.json(all("SELECT id FROM files WHERE owner_id = ? AND kind = 'customer_upload' ORDER BY id DESC LIMIT 100", req.user.id).map((r) => fileView(fileRow(r.id))));
});

function ownedModel(user, fileId) {
  if (!user) throw new UserError("Sign in to price your own files.", 401);
  const f = fileRow(Number(fileId));
  if (!f || f.kind !== "customer_upload" || f.owner_id !== user.id) throw new UserError("We couldn't find that upload on your account.", 404);
  if (!f.metrics) throw new UserError("That file needs a manual quote. Send it to us as a custom request.");
  if (!fitsBuildVolume(f.metrics.size)) throw new UserError("That part is larger than our build volume. Send it as a custom request and we'll look at splitting it.");
  return f;
}

shop.post("/quote", requireUser, (req, res) => {
  const f = ownedModel(req.user, req.body.fileId);
  res.json({ file: fileView(f), quote: quotePrint(f.metrics, req.body.settings, req.body.qty) });
});

// Try the configurator on a catalog part, no account or upload needed.
shop.post("/quote/demo", (req, res) => {
  const p = activeProduct(req.body.slug);
  const metrics = p?.model_file_id ? fileRow(p.model_file_id).metrics : null;
  if (!metrics) return res.status(404).json({ error: "That sample part isn't available." });
  res.json({ file: { name: `${p.name} (sample)`, metrics }, quote: quotePrint(metrics, req.body.settings, req.body.qty) });
});

// ---------- cart and orders ----------

function priceCart(user, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new UserError("Your cart is empty.");
  if (rawItems.length > 40) throw new UserError("That's a lot of lines. Split it into two orders.");
  const lines = [];
  const seenFiles = new Set();
  for (const [src, it] of rawItems.entries()) {
    if (it?.kind === "file" || it?.kind === "print") {
      const p = activeProduct(it.slug);
      if (!p) throw new UserError("A part in your cart is no longer available. Remove it and try again.");
      if (it.kind === "file") {
        if (p.file_price_cents == null || !p.model_file_id) throw new UserError(`${p.name} isn't sold as a file.`);
        if (seenFiles.has(p.id)) continue;
        seenFiles.add(p.id);
        lines.push({ src, kind: "file", name: `${p.name} — design file`, productId: p.id, fileId: p.model_file_id, slug: p.slug, settings: null, qty: 1, unitCents: p.file_price_cents, lineCents: p.file_price_cents, physical: false });
      } else {
        if (p.print_price_cents == null) throw new UserError(`${p.name} isn't offered as a print.`);
        const q = priceCatalogPrint(p, it.settings, it.qty);
        lines.push({ src, kind: "print", name: `${p.name} — printed`, productId: p.id, fileId: null, slug: p.slug, settings: q.settings, qty: q.qty, unitCents: q.unitCents, lineCents: q.lineCents, physical: true });
      }
    } else if (it?.kind === "custom_print") {
      const f = ownedModel(user, it.fileId);
      const q = quotePrint(f.metrics, it.settings, it.qty);
      lines.push({ src, kind: "custom_print", name: `Your file — ${f.original_name}`, productId: null, fileId: f.id, slug: null, settings: q.settings, qty: q.qty, unitCents: q.unitCents, lineCents: q.lineCents, setupCents: q.setupCents, hours: q.hours, grams: q.grams, leadDays: q.leadDays, physical: true });
    } else {
      throw new UserError("Your cart has an item we don't recognise. Clear it and try again.");
    }
  }
  if (!lines.length) throw new UserError("Your cart is empty.");
  return lines;
}

function totals(lines, methodId) {
  const subtotalCents = lines.reduce((s, l) => s + l.lineCents, 0);
  const hasPhysical = lines.some((l) => l.physical);
  const shipping = shippingFor(methodId, subtotalCents, hasPhysical);
  return { subtotalCents, hasPhysical, shipping, totalCents: subtotalCents + shipping.cents };
}

export function readAddress(a) {
  const addr = {
    name: str(a?.name, 80), line1: str(a?.line1, 120), line2: str(a?.line2, 120), city: str(a?.city, 80),
    region: str(a?.region, 60), postal: str(a?.postal, 20), country: str(a?.country, 60) || "United States", phone: str(a?.phone, 30),
  };
  for (const [k, label] of [["name", "a name"], ["line1", "a street address"], ["city", "a city"], ["region", "a state or region"], ["postal", "a postal code"]]) {
    if (!addr[k]) throw new UserError(`Add ${label} for shipping.`);
  }
  return addr;
}

shop.post("/cart/price", (req, res) => {
  const lines = priceCart(req.user, req.body.items);
  res.json({ lines, ...totals(lines, req.body.shipMethod) });
});

export function createOrder({ user, lines, shipMethod, address, note, requestId = null }) {
  const t = totals(lines, shipMethod);
  const shipTo = t.hasPhysical ? (t.shipping.id === "pickup" ? { name: str(address?.name, 80) || user.name, pickup: true } : readAddress(address)) : null;
  return tx(() => {
    const number = newNumber(BRAND.orderPrefix);
    const info = run(
      `INSERT INTO orders (number, user_id, email, subtotal_cents, shipping_cents, total_cents, ship_method, ship_to, customer_note, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      number, user.id, user.email, t.subtotalCents, t.shipping.cents, t.totalCents, t.shipping.id, shipTo ? JSON.stringify(shipTo) : null, str(note, 1000), requestId,
    );
    const orderId = Number(info.lastInsertRowid);
    for (const l of lines) {
      run(
        "INSERT INTO order_items (order_id, kind, product_id, file_id, name, settings, qty, unit_cents, line_cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        orderId, l.kind, l.productId, l.fileId, l.name, l.settings ? JSON.stringify(l.settings) : null, l.qty, l.unitCents, l.lineCents,
      );
    }
    run("INSERT INTO order_events (order_id, status, note) VALUES (?, 'received', 'Order placed. Awaiting payment.')", orderId);
    return get("SELECT * FROM orders WHERE id = ?", orderId);
  });
}

shop.post("/orders", requireUser, (req, res) => {
  const lines = priceCart(req.user, req.body.items);
  const order = createOrder({ user: req.user, lines, shipMethod: req.body.shipMethod, address: req.body.address, note: req.body.note });
  res.json(orderView(order));
});

shop.get("/orders", requireUser, (req, res) => {
  res.json(all("SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC", req.user.id).map((o) => orderView(o)));
});

shop.get("/orders/:number", requireUser, (req, res) => {
  const o = get("SELECT * FROM orders WHERE number = ? AND user_id = ?", String(req.params.number), req.user.id);
  if (!o) return res.status(404).json({ error: "We couldn't find that order on your account." });
  res.json(orderView(o));
});

// Guest tracking: order number plus the email it was placed with.
shop.post("/track", rateLimit(20, 10 * 60_000), (req, res) => {
  const number = str(req.body.number, 20).toUpperCase();
  const email = str(req.body.email, 160).toLowerCase();
  const o = get("SELECT * FROM orders WHERE number = ? AND lower(email) = ?", number, email);
  if (!o) return res.status(404).json({ error: "No order matches that number and email. Check both and try again." });
  res.json(orderView(o, { full: false }));
});

// ---------- library and downloads ----------

shop.get("/library", requireUser, (req, res) => {
  const rows = all(
    `SELECT DISTINCT p.slug, p.name, p.category, i.file_id, o.number, o.created_at
     FROM order_items i JOIN orders o ON o.id = i.order_id JOIN products p ON p.id = i.product_id
     WHERE o.user_id = ? AND i.kind = 'file' AND o.payment_status = 'paid' AND o.status != 'cancelled'
     ORDER BY o.id DESC`,
    req.user.id,
  );
  res.json(rows.map((r) => ({ slug: r.slug, name: r.name, category: r.category, fileId: r.file_id, order: r.number, purchasedAt: r.created_at, file: fileView(fileRow(r.file_id)) })));
});

function mayDownload(user, f) {
  if (user.role === "admin") return true;
  if (f.owner_id === user.id && f.kind === "customer_upload") return true;
  if (f.kind === "product_model") {
    return !!get(
      `SELECT 1 AS x FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.user_id = ? AND i.kind = 'file' AND i.file_id = ? AND o.payment_status = 'paid' AND o.status != 'cancelled'`,
      user.id, f.id,
    );
  }
  if (f.kind === "deliverable") {
    return !!get(
      `SELECT 1 AS x FROM request_files rf JOIN requests r ON r.id = rf.request_id JOIN orders o ON o.request_id = r.id
       WHERE rf.file_id = ? AND r.user_id = ? AND o.payment_status = 'paid' AND o.status != 'cancelled'`,
      f.id, user.id,
    );
  }
  return false;
}

shop.get("/files/:id/download", requireUser, (req, res) => {
  const f = fileRow(Number(req.params.id));
  // Same answer whether the file is missing or just not yours.
  if (!f || !mayDownload(req.user, f)) return res.status(404).json({ error: "File not found." });
  sendStored(res, f);
});

// ---------- custom requests ----------

shop.post("/requests", requireUser, (req, res) => {
  const kind = req.body.kind === "print" ? "print" : "design";
  const title = str(req.body.title, 120);
  const description = str(req.body.description, 4000);
  if (!title) throw new UserError("Give your request a short title.");
  if (description.length < 20) throw new UserError("Describe what you need in a sentence or two, so we can quote it.");
  const fileIds = Array.isArray(req.body.fileIds) ? [...new Set(req.body.fileIds.map(Number))].slice(0, 8) : [];
  for (const id of fileIds) {
    const f = fileRow(id);
    if (!f || f.owner_id !== req.user.id || f.kind !== "customer_upload") throw new UserError("One of the attached files isn't on your account.");
  }
  const open = get("SELECT COUNT(*) AS n FROM requests WHERE user_id = ? AND status IN ('new','reviewing')", req.user.id).n;
  if (open >= 10) throw new UserError("You have several requests waiting on us already. We'll get to them first.", 429);
  const r = tx(() => {
    const info = run(
      "INSERT INTO requests (number, user_id, kind, title, description, budget, wants_print) VALUES (?, ?, ?, ?, ?, ?, ?)",
      newNumber("RQ"), req.user.id, kind, title, description, str(req.body.budget, 60), req.body.wantsPrint ? 1 : 0,
    );
    const id = Number(info.lastInsertRowid);
    for (const fid of fileIds) run("INSERT INTO request_files (request_id, file_id) VALUES (?, ?)", id, fid);
    return get("SELECT * FROM requests WHERE id = ?", id);
  });
  res.json(requestView(r));
});

shop.get("/requests", requireUser, (req, res) => {
  res.json(all("SELECT * FROM requests WHERE user_id = ? ORDER BY id DESC", req.user.id).map(requestView));
});

const ownRequest = (req) => get("SELECT * FROM requests WHERE number = ? AND user_id = ?", String(req.params.number), req.user.id);

shop.get("/requests/:number", requireUser, (req, res) => {
  const r = ownRequest(req);
  if (!r) return res.status(404).json({ error: "We couldn't find that request on your account." });
  res.json(requestView(r));
});

// Accepting a quote turns the request into an order at the quoted price.
shop.post("/requests/:number/accept", requireUser, (req, res) => {
  const r = ownRequest(req);
  if (!r) return res.status(404).json({ error: "We couldn't find that request on your account." });
  if (r.status !== "quoted" || !(r.quote_cents > 0)) throw new UserError("This request doesn't have an open quote to accept.", 409);
  const physical = !!r.wants_print || r.kind === "print";
  const line = { kind: "custom_job", name: `Custom ${r.kind === "print" ? "print" : "design"} — ${r.title}`, productId: null, fileId: null, settings: null, qty: 1, unitCents: r.quote_cents, lineCents: r.quote_cents, physical };
  const order = createOrder({ user: req.user, lines: [line], shipMethod: req.body.shipMethod, address: req.body.address, note: "", requestId: r.id });
  run("UPDATE requests SET status = 'accepted', updated_at = datetime('now') WHERE id = ?", r.id);
  res.json({ order: orderView(order), request: requestView(get("SELECT * FROM requests WHERE id = ?", r.id)) });
});

shop.post("/requests/:number/decline", requireUser, (req, res) => {
  const r = ownRequest(req);
  if (!r) return res.status(404).json({ error: "We couldn't find that request on your account." });
  if (r.status !== "quoted") throw new UserError("This request doesn't have an open quote.", 409);
  run("UPDATE requests SET status = 'declined', updated_at = datetime('now') WHERE id = ?", r.id);
  res.json(requestView(get("SELECT * FROM requests WHERE id = ?", r.id)));
});
