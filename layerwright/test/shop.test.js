// End-to-end checks against a throwaway database: measuring, quoting, and the
// rule that matters most for a shop selling files: no payment, no download.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lw-test-"));
process.env.DATA_DIR = dir;
process.env.ADMIN_EMAIL = "boss@example.com";
process.env.ADMIN_PASSWORD = "staff-password-123";

let server, base, stl, pricing, meshgen;

function client() {
  let cookie = "";
  return async (method, url, body, isForm = false) => {
    const res = await fetch(base + url, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body && !isForm ? { "content-type": "application/json" } : {}) },
      body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : await res.arrayBuffer() };
  };
}

before(async () => {
  const mod = await import("../server/index.js");
  stl = await import("../server/stl.js");
  pricing = await import("../server/pricing.js");
  meshgen = await import("../server/meshgen.js");
  mod.bootstrap();
  await new Promise((r) => { server = mod.app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const cube = (s) => {
  const v = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i])));
};

test("measures a 20 mm cube", () => {
  const m = stl.measure(stl.parseSTL(stl.writeSTL(cube(20))));
  assert.equal(m.volumeCm3, 8);
  assert.equal(m.areaCm2, 24);
  assert.deepEqual(m.size, [20, 20, 20]);
});

test("every starter part is a closed solid", () => {
  for (const [slug, make] of Object.entries(meshgen.PARTS)) {
    const tris = make();
    const edges = new Map();
    const key = (i) => `${tris[i].toFixed(3)},${tris[i + 1].toFixed(3)},${tris[i + 2].toFixed(3)}`;
    for (let i = 0; i < tris.length; i += 9) {
      const k = [key(i), key(i + 3), key(i + 6)];
      for (let e = 0; e < 3; e++) {
        const a = k[e], b = k[(e + 1) % 3];
        edges.set(`${a}|${b}`, (edges.get(`${a}|${b}`) || 0) + 1);
      }
    }
    for (const [e, n] of edges) {
      const [a, b] = e.split("|");
      assert.equal(n, edges.get(`${b}|${a}`), `${slug} has an open edge`);
    }
    assert.ok(stl.measure(tris).signedVolume > 0, `${slug} is inside out`);
  }
});

test("quotes rise with infill, strength of material and rush", () => {
  const m = { volumeCm3: 60, areaCm2: 120, size: [50, 40, 30] };
  const q = (s, qty = 1) => pricing.quotePrint(m, s, qty);
  assert.ok(q({ infill: 80 }).lineCents > q({ infill: 20 }).lineCents);
  assert.ok(q({ material: "pa-cf" }).lineCents > q({ material: "pla" }).lineCents);
  assert.ok(q({ leadTime: "rush" }).lineCents > q({}).lineCents);
  assert.ok(q({ layerHeight: "0.12" }).hours > q({ layerHeight: "0.28" }).hours);
  assert.ok(q({}, 10).unitCents < q({}, 1).unitCents);
  assert.throws(() => q({ material: "unobtainium" }));
  assert.equal(pricing.fitsBuildVolume([300, 10, 10]), false);
});

test("a file can only be downloaded after the order is paid", async () => {
  const buyer = client(), other = client(), staff = client(), guest = client();
  assert.equal((await buyer("POST", "/auth/register", { name: "Buyer", email: "buyer@example.com", password: "long-enough-pw" })).status, 200);
  await other("POST", "/auth/register", { name: "Other", email: "other@example.com", password: "long-enough-pw" });
  assert.equal((await staff("POST", "/auth/login", { email: "boss@example.com", password: "staff-password-123" })).status, 200);

  const order = (await buyer("POST", "/orders", { items: [{ kind: "file", slug: "spur-gear-24t" }] })).body;
  assert.equal(order.totalCents, 400);
  assert.equal(order.digitalOnly, true);
  const fileId = order.items[0].fileId;

  assert.equal((await guest("GET", `/files/${fileId}/download`)).status, 401);
  assert.equal((await buyer("GET", `/files/${fileId}/download`)).status, 404, "unpaid buyer is refused");
  assert.equal((await buyer("GET", "/library")).body.length, 0);

  assert.equal((await buyer("PATCH", `/admin/orders/${order.number}`, { paymentStatus: "paid" })).status, 403, "customers can't mark orders paid");
  const paid = (await staff("PATCH", `/admin/orders/${order.number}`, { paymentStatus: "paid" })).body;
  assert.equal(paid.status, "delivered", "paid file orders complete on their own");

  const dl = await buyer("GET", `/files/${fileId}/download`);
  assert.equal(dl.status, 200);
  assert.ok(dl.body.byteLength > 10_000);
  assert.equal((await other("GET", `/files/${fileId}/download`)).status, 404, "someone else's purchase doesn't unlock it");
  assert.equal((await other("GET", `/orders/${order.number}`)).status, 404);

  const preview = await guest("GET", "/products/spur-gear-24t/preview");
  assert.equal(preview.status, 200);
  assert.notEqual(preview.body.byteLength, dl.body.byteLength, "public preview is not the sold file");
});

test("uploads are private, priced server-side, and move through to shipping", async () => {
  const maker = client(), nosy = client(), staff = client();
  await maker("POST", "/auth/register", { name: "Maker", email: "maker@example.com", password: "long-enough-pw" });
  await nosy("POST", "/auth/register", { name: "Nosy", email: "nosy@example.com", password: "long-enough-pw" });
  await staff("POST", "/auth/login", { email: "boss@example.com", password: "staff-password-123" });

  const fd = new FormData();
  fd.append("file", new Blob([stl.writeSTL(cube(30))]), "cube.stl");
  const up = (await maker("POST", "/uploads", fd, true)).body;
  assert.equal(up.file.metrics.volumeCm3, 27);
  assert.equal((await nosy("POST", "/quote", { fileId: up.file.id })).status, 404);
  assert.equal((await nosy("GET", `/files/${up.file.id}/download`)).status, 404);

  const bad = new FormData();
  bad.append("file", new Blob(["<script>alert(1)</script>"]), "page.html");
  assert.equal((await maker("POST", "/uploads", bad, true)).status, 400);

  const item = { kind: "custom_print", fileId: up.file.id, settings: { material: "petg", infill: 40 }, qty: 2, unitCents: 1, lineCents: 1 };
  const quote = (await maker("POST", "/quote", item)).body.quote;
  assert.equal((await maker("POST", "/orders", { items: [item] })).status, 400, "physical orders need an address");
  const order = (await maker("POST", "/orders", { items: [item], shipMethod: "standard", address: { name: "M", line1: "1 Main St", city: "Town", region: "IL", postal: "60000" } })).body;
  assert.equal(order.subtotalCents, quote.lineCents, "client-sent prices are ignored");

  assert.equal((await staff("PATCH", `/admin/orders/${order.number}`, { status: "shipped" })).status, 400, "shipping needs tracking");
  const shipped = (await staff("PATCH", `/admin/orders/${order.number}`, { status: "shipped", carrier: "ups", trackingNumber: "1Z999AA10123456784" })).body;
  assert.match(shipped.trackingUrl, /ups\.com.*1Z999AA10123456784/);

  assert.equal((await client()("POST", "/track", { number: order.number, email: "nosy@example.com" })).status, 404);
  const tracked = (await client()("POST", "/track", { number: order.number, email: "maker@example.com" })).body;
  assert.equal(tracked.status, "shipped");
  assert.equal(tracked.shipTo, undefined, "guest tracking doesn't expose the address");
});

test("custom request: quote, accept, deliver", async () => {
  const c = client(), staff = client();
  await c("POST", "/auth/register", { name: "Client", email: "client@example.com", password: "long-enough-pw" });
  await staff("POST", "/auth/login", { email: "boss@example.com", password: "staff-password-123" });
  const r = (await c("POST", "/requests", { title: "Knob", description: "A replacement knob, 30 mm across, D-shaft." })).body;
  assert.equal((await c("POST", `/requests/${r.number}/accept`, {})).status, 409, "nothing to accept before a quote");
  await staff("PATCH", `/admin/requests/${r.number}`, { quote: "45", quoteNote: "One revision included." });
  const out = (await c("POST", `/requests/${r.number}/accept`, {})).body;
  assert.equal(out.order.totalCents, 4500);

  const fd = new FormData();
  fd.append("file", new Blob([stl.writeSTL(cube(10))]), "knob.stl");
  const delivered = (await staff("POST", `/admin/requests/${r.number}/deliverable`, fd, true)).body;
  const fileId = delivered.files.find((f) => f.role === "deliverable").id;
  assert.equal((await c("GET", `/files/${fileId}/download`)).status, 404, "deliverable is locked until paid");
  await staff("PATCH", `/admin/orders/${out.order.number}`, { paymentStatus: "paid" });
  assert.equal((await c("GET", `/files/${fileId}/download`)).status, 200);
});

test("cross-site writes are refused", async () => {
  const res = await fetch(base + "/auth/logout", { method: "POST", headers: { origin: "https://evil.example" } });
  assert.equal(res.status, 403);
});
