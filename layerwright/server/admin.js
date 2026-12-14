// Back-office API: everything here requires a staff account.
import express from "express";
import { CARRIERS, ORDER_STATUSES, ORDER_STATUS_LABELS, REQUEST_STATUSES, UPLOADS } from "./config.js";
import { all, get, run, tx } from "./db.js";
import { UserError, deleteStored, fileRow, fileView, saveFile, savePreview, upload } from "./files.js";
import { orderView, productView, requestView } from "./shop.js";

export const admin = express.Router();

const str = (v, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const cents = (v, label) => {
  if (v === "" || v == null) return null;
  const n = Math.round(Number(v) * 100);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new UserError(`${label} must be a dollar amount.`);
  return n;
};

// ---------- dashboard ----------

admin.get("/stats", (_req, res) => {
  const byStatus = Object.fromEntries(all("SELECT status, COUNT(*) AS n FROM orders GROUP BY status").map((r) => [r.status, r.n]));
  const money = get(
    `SELECT COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total_cents END), 0) AS paid,
            COALESCE(SUM(CASE WHEN payment_status = 'unpaid' AND status != 'cancelled' THEN total_cents END), 0) AS outstanding,
            COUNT(*) AS orders FROM orders`,
  );
  const days = all(
    `SELECT date(created_at) AS day, COUNT(*) AS orders, SUM(total_cents) AS cents
     FROM orders WHERE created_at >= date('now', '-13 days') AND status != 'cancelled' GROUP BY day ORDER BY day`,
  );
  res.json({
    byStatus,
    paidCents: money.paid,
    outstandingCents: money.outstanding,
    orders: money.orders,
    inProduction: ["queued", "printing", "finishing", "qc"].reduce((s, k) => s + (byStatus[k] || 0), 0),
    awaitingPayment: get("SELECT COUNT(*) AS n FROM orders WHERE payment_status = 'unpaid' AND status != 'cancelled'").n,
    openRequests: get("SELECT COUNT(*) AS n FROM requests WHERE status IN ('new','reviewing')").n,
    customers: get("SELECT COUNT(*) AS n FROM users WHERE role = 'customer'").n,
    products: get("SELECT COUNT(*) AS n FROM products WHERE active = 1").n,
    days,
  });
});

// ---------- orders ----------

const adminOrder = (o) => ({ ...orderView(o), customer: get("SELECT name, email FROM users WHERE id = ?", o.user_id) });

admin.get("/orders", (req, res) => {
  const status = str(req.query.status, 20);
  const rows = status === "open"
    ? all("SELECT * FROM orders WHERE status NOT IN ('delivered','cancelled') ORDER BY id DESC LIMIT 500")
    : status
      ? all("SELECT * FROM orders WHERE status = ? ORDER BY id DESC LIMIT 500", status)
      : all("SELECT * FROM orders ORDER BY id DESC LIMIT 500");
  res.json(rows.map(adminOrder));
});

const findOrder = (number) => get("SELECT * FROM orders WHERE number = ?", String(number));

admin.get("/orders/:number", (req, res) => {
  const o = findOrder(req.params.number);
  if (!o) return res.status(404).json({ error: "Order not found." });
  res.json(adminOrder(o));
});

admin.patch("/orders/:number", (req, res) => {
  const o = findOrder(req.params.number);
  if (!o) return res.status(404).json({ error: "Order not found." });
  const b = req.body || {};
  const note = str(b.note, 500);
  tx(() => {
    if (b.carrier !== undefined || b.trackingNumber !== undefined) {
      const carrier = str(b.carrier ?? o.carrier ?? "", 20);
      if (carrier && !CARRIERS[carrier]) throw new UserError("Unknown carrier.");
      const tracking = str(b.trackingNumber ?? o.tracking_number ?? "", 60);
      if (tracking && !/^[A-Za-z0-9 -]+$/.test(tracking)) throw new UserError("Tracking numbers are letters and digits only.");
      run("UPDATE orders SET carrier = ?, tracking_number = ? WHERE id = ?", carrier || null, tracking || null, o.id);
      o.carrier = carrier || null;
      o.tracking_number = tracking || null;
    }
    if (b.paymentStatus && b.paymentStatus !== o.payment_status) {
      if (!["unpaid", "paid", "refunded"].includes(b.paymentStatus)) throw new UserError("Unknown payment status.");
      run("UPDATE orders SET payment_status = ? WHERE id = ?", b.paymentStatus, o.id);
      const label = { paid: "Payment received.", refunded: "Payment refunded.", unpaid: "Payment marked as outstanding." }[b.paymentStatus];
      run("INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)", o.id, o.status, label);
      // Nothing to make or ship: a paid file order is complete straight away.
      const digitalOnly = !all("SELECT kind FROM order_items WHERE order_id = ?", o.id).some((i) => i.kind !== "file");
      if (b.paymentStatus === "paid" && digitalOnly && o.status !== "delivered" && !b.status) b.status = "delivered";
    }
    if (b.status && b.status !== o.status) {
      if (b.status !== "cancelled" && !ORDER_STATUSES.includes(b.status)) throw new UserError("Unknown order status.");
      if (b.status === "shipped" && o.ship_method !== "pickup" && o.ship_method !== "digital" && !o.tracking_number) {
        throw new UserError("Add a carrier and tracking number before marking this shipped.");
      }
      run("UPDATE orders SET status = ? WHERE id = ?", b.status, o.id);
      run("INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)", o.id, b.status, note || `${ORDER_STATUS_LABELS[b.status]}.`);
    } else if (note) {
      run("INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)", o.id, o.status, note);
    }
    run("UPDATE orders SET updated_at = datetime('now') WHERE id = ?", o.id);
  });
  res.json(adminOrder(findOrder(o.number)));
});

// ---------- products ----------

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
const productFiles = upload.fields([{ name: "model", maxCount: 1 }, { name: "image", maxCount: 1 }]);
const adminProduct = (p) => ({ ...productView(p), id: p.id, modelFileId: p.model_file_id, sold: get("SELECT COALESCE(SUM(qty),0) AS n FROM order_items WHERE product_id = ?", p.id).n });

admin.get("/products", (_req, res) => {
  res.json(all("SELECT * FROM products ORDER BY active DESC, category, name").map(adminProduct));
});

function readProductFields(b) {
  const name = str(b.name, 80);
  if (!name) throw new UserError("Give the part a name.");
  return {
    name,
    tagline: str(b.tagline, 140),
    description: str(b.description, 3000),
    category: str(b.category, 40) || "General",
    file: cents(b.filePrice, "File price"),
    print: cents(b.printPrice, "Print price"),
    active: b.active === "0" || b.active === false ? 0 : 1,
  };
}

function storeProductFiles(req, slug) {
  const out = {};
  const model = req.files?.model?.[0];
  if (model) {
    const { file, tris } = saveFile({ buffer: model.buffer, originalName: model.originalname, kind: "product_model", allowed: UPLOADS.modelExt });
    out.model_file_id = file.id;
    out.preview_file_id = tris ? savePreview(tris, `${slug}.stl`).id : null;
  }
  const image = req.files?.image?.[0];
  if (image) out.image_file_id = saveFile({ buffer: image.buffer, originalName: image.originalname, kind: "product_image", allowed: UPLOADS.imageExt }).file.id;
  return out;
}

admin.post("/products", productFiles, (req, res) => {
  const f = readProductFields(req.body);
  let slug = slugify(f.name) || "part";
  if (get("SELECT 1 AS x FROM products WHERE slug = ?", slug)) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
  const files = storeProductFiles(req, slug);
  if (f.file != null && !files.model_file_id) throw new UserError("Attach the model file to sell this as a download.");
  if (f.file == null && f.print == null) throw new UserError("Set a file price, a print price, or both.");
  const info = run(
    `INSERT INTO products (slug, name, tagline, description, category, file_price_cents, print_price_cents, model_file_id, preview_file_id, image_file_id, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    slug, f.name, f.tagline, f.description, f.category, f.file, f.print, files.model_file_id ?? null, files.preview_file_id ?? null, files.image_file_id ?? null, f.active,
  );
  res.json(adminProduct(get("SELECT * FROM products WHERE id = ?", Number(info.lastInsertRowid))));
});

admin.patch("/products/:id", productFiles, (req, res) => {
  const p = get("SELECT * FROM products WHERE id = ?", Number(req.params.id));
  if (!p) return res.status(404).json({ error: "Product not found." });
  const f = readProductFields(req.body);
  const files = storeProductFiles(req, p.slug);
  const modelId = files.model_file_id ?? p.model_file_id;
  if (f.file != null && !modelId) throw new UserError("Attach the model file to sell this as a download.");
  if (f.file == null && f.print == null) throw new UserError("Set a file price, a print price, or both.");
  run(
    `UPDATE products SET name = ?, tagline = ?, description = ?, category = ?, file_price_cents = ?, print_price_cents = ?,
       model_file_id = ?, preview_file_id = ?, image_file_id = ?, active = ? WHERE id = ?`,
    f.name, f.tagline, f.description, f.category, f.file, f.print, modelId,
    files.model_file_id ? files.preview_file_id : p.preview_file_id, files.image_file_id ?? p.image_file_id, f.active, p.id,
  );
  res.json(adminProduct(get("SELECT * FROM products WHERE id = ?", p.id)));
});

// ---------- custom requests ----------

const adminRequest = (r) => ({ ...requestView(r), customer: get("SELECT name, email FROM users WHERE id = ?", r.user_id) });
const findRequest = (number) => get("SELECT * FROM requests WHERE number = ?", String(number));

admin.get("/requests", (_req, res) => {
  res.json(all("SELECT * FROM requests ORDER BY id DESC LIMIT 500").map(adminRequest));
});

admin.get("/requests/:number", (req, res) => {
  const r = findRequest(req.params.number);
  if (!r) return res.status(404).json({ error: "Request not found." });
  res.json(adminRequest(r));
});

admin.patch("/requests/:number", (req, res) => {
  const r = findRequest(req.params.number);
  if (!r) return res.status(404).json({ error: "Request not found." });
  const b = req.body || {};
  if (b.quote !== undefined) {
    if (get("SELECT 1 AS x FROM orders WHERE request_id = ?", r.id)) throw new UserError("This quote was already accepted and can't be changed.", 409);
    const q = cents(b.quote, "Quote");
    if (!(q > 0)) throw new UserError("Enter the quote as a dollar amount.");
    run("UPDATE requests SET quote_cents = ?, quote_note = ?, status = 'quoted', updated_at = datetime('now') WHERE id = ?", q, str(b.quoteNote, 1500), r.id);
  } else if (b.status) {
    if (!REQUEST_STATUSES.includes(b.status)) throw new UserError("Unknown request status.");
    run("UPDATE requests SET status = ?, updated_at = datetime('now') WHERE id = ?", b.status, r.id);
  }
  res.json(adminRequest(findRequest(r.number)));
});

// Attach the finished design. The customer can download it once their order is paid.
admin.post("/requests/:number/deliverable", upload.single("file"), (req, res) => {
  const r = findRequest(req.params.number);
  if (!r) return res.status(404).json({ error: "Request not found." });
  if (!req.file) throw new UserError("Choose a file to attach.");
  const { file } = saveFile({ buffer: req.file.buffer, originalName: req.file.originalname, kind: "deliverable", allowed: [...UPLOADS.modelExt, ...UPLOADS.docExt, ...UPLOADS.imageExt] });
  run("INSERT INTO request_files (request_id, file_id, role) VALUES (?, ?, 'deliverable')", r.id, file.id);
  run("UPDATE requests SET status = 'delivered', updated_at = datetime('now') WHERE id = ?", r.id);
  res.json(adminRequest(findRequest(r.number)));
});

// ---------- files ----------

admin.get("/files", (_req, res) => {
  const rows = all(
    `SELECT f.id, u.email AS owner FROM files f LEFT JOIN users u ON u.id = f.owner_id
     WHERE f.kind != 'product_preview' ORDER BY f.id DESC LIMIT 500`,
  );
  res.json(rows.map((r) => ({ ...fileView(fileRow(r.id)), owner: r.owner })));
});

admin.delete("/files/:id", (req, res) => {
  const id = Number(req.params.id);
  const f = fileRow(id);
  if (!f) return res.status(404).json({ error: "File not found." });
  const used = get("SELECT 1 AS x FROM products WHERE model_file_id = ?1 OR image_file_id = ?1 OR preview_file_id = ?1", id)
    || get("SELECT 1 AS x FROM order_items WHERE file_id = ?", id)
    || get("SELECT 1 AS x FROM request_files WHERE file_id = ?", id);
  if (used) throw new UserError("That file is attached to a product, order or request, so it's kept.", 409);
  deleteStored(id);
  res.json({ ok: true });
});
