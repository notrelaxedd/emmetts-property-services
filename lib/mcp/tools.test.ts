import { describe, expect, it } from "vitest";
import { callTool, CALLS_PER_MINUTE } from "./server";
import { TOOLS } from "./tools";
import { MAX_ROWS } from "./db";
import { ID, NOW, SECRETS, fixtureDb } from "./test-fixtures";
import type { FakeDb } from "@/lib/ops/test-utils";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(db: FakeDb, name: string, args: unknown = {}) {
  const res = await callTool(db, name, args, NOW);
  const body = JSON.parse((res.content[0] as { text: string }).text) as Json;
  return { isError: res.isError === true, body, raw: (res.content[0] as { text: string }).text };
}

/** No secret planted in the fixtures may appear in any tool output. */
function expectNoSecrets(raw: string) {
  for (const [k, v] of Object.entries(SECRETS)) expect(raw, `leaked ${k}`).not.toContain(String(v));
  for (const f of ["\"email\":", "stripe", "unsubscribe", "respond_token", "hourly_rate", "profit", "margin", "wage", "photo_paths", "paid_at", "payment_method"])
    expect(raw, `leaked field ${f}`).not.toContain(f);
}

const READ_TOOLS = ["list_leads", "get_lead", "list_customers", "get_customer", "get_schedule", "list_crew", "list_snow_pushes", "get_price_sheet", "list_drafts"];

describe("tool set", () => {
  it("is exactly the read tools plus the three draft tools", () => {
    expect(TOOLS.map((t) => t.name).sort()).toEqual([...READ_TOOLS, "create_quote_draft", "create_message_draft"].sort());
  });
  it("has no tool that sends, schedules, charges, refunds, updates or deletes", () => {
    for (const t of TOOLS) expect(t.name).not.toMatch(/send|schedule_job|book|charge|refund|pay|update|delete|cancel|approve/);
  });
});

describe("read tools: happy paths", () => {
  it("list_leads: newest first, customer limited to scheduler fields, last contact", async () => {
    const db = fixtureDb();
    const { isError, body, raw } = await call(db, "list_leads");
    expect(isError).toBe(false);
    expect(body.leads.map((l: Json) => l.id)).toEqual([ID.leadBob, ID.leadMaria]);
    const maria = body.leads[1];
    expect(maria).toMatchObject({
      source: "door",
      door_rep: "Caden",
      wants_date: "2026-10-15",
      requested_services: ["Leaf Removal"],
      preferred_days: ["Tuesday"],
      customer: { name: "Maria Lopez", phone: "(440) 555-0101", address: "19000 Detroit Rd, Rocky River, OH", has_email: true, notes: "Gate code 1234" },
    });
    // Latest contact: the conversation logged on 2026-11-25 (noon New York).
    expect(maria.last_contact_at).toBe("2026-11-25T17:00:00.000Z");
    expect(maria.days_since_contact).toBe(5);
    expectNoSecrets(raw);
  });

  it("list_leads: status and stale_days filters", async () => {
    const db = fixtureDb();
    expect((await call(db, "list_leads", { status: "new" })).body.leads.map((l: Json) => l.id)).toEqual([ID.leadBob]);
    const stale = await call(db, "list_leads", { stale_days: 4 });
    expect(stale.body.leads.map((l: Json) => l.id)).toEqual([ID.leadMaria]);
    expect(stale.body.scanned).toBe(2);
    expect((await call(db, "list_leads", { stale_days: 30 })).body.leads).toEqual([]);
  });

  it("get_lead: quotes with items and a history, no internal or payment data", async () => {
    const db = fixtureDb();
    const { isError, body, raw } = await call(db, "get_lead", { id: ID.leadMaria });
    expect(isError).toBe(false);
    expect(body.lead.id).toBe(ID.leadMaria);
    expect(body.quotes).toHaveLength(1);
    expect(body.quotes[0]).toMatchObject({ status: "accepted", total: 240 });
    expect(body.quotes[0].items).toEqual([
      { description: "Leaf Removal", price: 240, status: "priced" },
      { description: "Tree removal (referred)", price: null, status: "referred" },
    ]);
    expect(body.history.map((h: Json) => h.type)).toEqual([
      "conversation", "message_sent", "quote_accepted", "message_sent", "quote_sent", "message_sent", "lead_created",
    ]);
    // Quote messages carry pay links / the Stripe invoice URL: no text at all. Other messages lose their links.
    const msgs = body.history.filter((h: Json) => h.type === "message_sent");
    expect(msgs.filter((m: Json) => m.kind === "quote")).toEqual([
      expect.objectContaining({ subject: null, body: null, text_withheld: "payment message" }),
      expect.objectContaining({ subject: null, body: null, text_withheld: "payment message" }),
    ]);
    expect(msgs.find((m: Json) => m.kind === "custom")).toMatchObject({ subject: "Thanks!", body: "Thanks Maria. Leave us a review: [link removed]" });
    expect(raw).not.toMatch(/https?:|quote\/pay|invoice/i);
    expect(body.customer_services).toEqual(["Leaf Removal", "Snow removal (per push)"]);
    expectNoSecrets(raw);
  });

  it("list_customers: search by name, address and phone digits; services included", async () => {
    const db = fixtureDb();
    const byName = await call(db, "list_customers", { search: "maria" });
    expect(byName.body.customers.map((c: Json) => c.id)).toEqual([ID.maria]);
    expect(byName.body.customers[0].services).toEqual(["Leaf Removal", "Snow removal (per push)"]);
    expect(Object.keys(byName.body.customers[0]).sort()).toEqual(["address", "has_email", "id", "name", "notes", "phone", "services"]);
    expect((await call(db, "list_customers", { search: "Lakewood" })).body.customers.map((c: Json) => c.id)).toEqual([ID.bob]);
    expect((await call(db, "list_customers", { search: "4405550101" })).body.customers.map((c: Json) => c.id)).toEqual([ID.maria]);
    expect((await call(db, "list_customers", { search: "555-0101" })).body.customers.map((c: Json) => c.id)).toEqual([ID.maria]);
    // Digits must be in a row: "450" is scattered through 440-555-0101 but is not in it.
    expect((await call(db, "list_customers", { search: "450" })).body.customers).toEqual([]);
    expect((await call(db, "list_customers", { search: "450 Elm St" })).body.customers).toEqual([]);
    const all = await call(db, "list_customers");
    expect(all.body.customers.map((c: Json) => c.id)).toEqual([ID.bob, ID.maria]);
    expectNoSecrets(all.raw + byName.raw);
  });

  it("get_customer: services, recurring snow, leads, jobs, conversations", async () => {
    const db = fixtureDb();
    const { isError, body, raw } = await call(db, "get_customer", { id: ID.maria });
    expect(isError).toBe(false);
    expect(body.customer.name).toBe("Maria Lopez");
    expect(body.recurring).toEqual([{ service: "snow removal", active: true, per_push_price: 45, notes: "Long drive" }]);
    expect(body.leads.map((l: Json) => l.id)).toEqual([ID.leadMaria]);
    expect(body.jobs).toEqual([
      { id: ID.jobMaria, status: "booked", start_at: "2026-12-03T14:00:00Z", end_at: "2026-12-03T17:00:00Z", completed_at: null, services: ["Leaf Removal"], notes: "Back yard first" },
    ]);
    expect(body.conversations).toHaveLength(1);
    expectNoSecrets(raw);
  });

  it("get_schedule: jobs in range with local times, address, services and holding crew only", async () => {
    const db = fixtureDb();
    const { isError, body, raw } = await call(db, "get_schedule", { from: "2026-12-01", to: "2026-12-07" });
    expect(isError).toBe(false);
    expect(body.jobs).toHaveLength(1);
    expect(body.jobs[0]).toMatchObject({
      id: ID.jobMaria,
      date: "2026-12-03",
      start_time: "09:00",
      end_time: "12:00",
      customer: { name: "Maria Lopez", address: "19000 Detroit Rd, Rocky River, OH", phone: "(440) 555-0101" },
      services: ["Leaf Removal"],
      crew: [{ id: ID.crewA, name: "Alex Crew", status: "confirmed" }],
    });
    expect((await call(db, "get_schedule", { from: "2026-12-04", to: "2026-12-31" })).body.jobs).toEqual([]);
    expectNoSecrets(raw);
  });

  it("list_crew: active crew only, hours sorted, upcoming exceptions, no pay or contact", async () => {
    const db = fixtureDb();
    const { body, raw } = await call(db, "list_crew");
    expect(body.crew).toHaveLength(1);
    expect(body.crew[0]).toEqual({
      id: ID.crewA,
      name: "Alex Crew",
      paused: false,
      max_hours_week: 30,
      weekly_hours: [
        { day: "Wednesday", start: "08:00", end: "11:00" },
        { day: "Wednesday", start: "13:00", end: "17:00" },
      ],
      exceptions: [{ kind: "time_off", status: "approved", from: "2026-12-10", to: "2026-12-12", start: null, end: null, whole_day: true, note: "Trip" }],
    });
    expect(raw).not.toContain("440-555-9999");
    expectNoSecrets(raw);
  });

  it("list_snow_pushes: price falls back like billing; month and customer filters; per-customer counts", async () => {
    const db = fixtureDb();
    const all = await call(db, "list_snow_pushes");
    expect(all.body.pushes.map((p: Json) => p.price)).toEqual([45, 45, 45]); // null push price -> customer's 45
    expect(all.body.per_customer).toEqual([{ customer_id: ID.maria, name: "Maria Lopez", pushes: 3, total: 135 }]);
    const nov = await call(db, "list_snow_pushes", { month: "2026-11", customer_id: ID.maria });
    expect(nov.body.pushes.map((p: Json) => p.date)).toEqual(["2026-11-30", "2026-11-15"]);
    expect((await call(db, "list_snow_pushes", { customer_id: ID.bob })).body).toMatchObject({ pushes: [], note: "not a snow customer" });
    expectNoSecrets(all.raw);
  });

  it("get_price_sheet: empty sheet says so; filled sheet returns rows", async () => {
    expect((await call(fixtureDb(), "get_price_sheet")).body).toEqual({ rows: [], note: "price sheet not filled in yet" });
    const db = fixtureDb({
      price_sheet: [{ service: "Leaf Removal", priced_per: "visit", small_price: 150, medium_price: 225, large_price: 300, minimum_charge: 100, addon_price: null, agent_can_quote: "yes", notes: null }],
    });
    const { body } = await call(db, "get_price_sheet");
    expect(body.rows).toEqual([{ service: "Leaf Removal", priced_per: "visit", small_price: 150, medium_price: 225, large_price: 300, minimum_charge: 100, addon_price: null, agent_can_quote: "yes", notes: null }]);
  });
});

describe("draft tools", () => {
  /** Every table except the two the draft tools may write. */
  const snapshot = (db: FakeDb) =>
    JSON.stringify(Object.fromEntries(Object.entries(db.tables).filter(([t]) => t !== "agent_drafts" && t !== "agent_action_log")));

  it("create_quote_draft: saves pending_owner, null price allowed, writes nothing else", async () => {
    const db = fixtureDb({ price_sheet: [{ service: "Leaf Removal", agent_can_quote: "ask_first" }] });
    const before = snapshot(db);
    const { isError, body } = await call(db, "create_quote_draft", {
      lead_id: ID.leadMaria,
      line_items: [
        { service: "Leaf Removal", quantity: 1, unit_price: 200 },
        { service: "Gutter cleaning", quantity: 2, unit_price: null },
      ],
      notes: "Big oak in back",
    });
    expect(isError).toBe(false);
    expect(body).toMatchObject({ status: "pending_owner", sent: false });
    expect(body.payload).toMatchObject({ priced_total: 200, unpriced_items: 1, customer_name: "Maria Lopez" });
    expect(body.payload.warnings[0]).toMatch(/ask_first/);
    expect(db.tables.agent_drafts).toHaveLength(1);
    expect(db.tables.agent_drafts[0]).toMatchObject({ kind: "quote", lead_id: ID.leadMaria, customer_id: ID.maria, status: "pending_owner" });
    expect(snapshot(db)).toBe(before);
    expect(db.tables.agent_action_log.at(-1)).toMatchObject({ tool: "create_quote_draft", draft_id: body.draft_id, ok: true });
  });

  it("create_quote_draft: customer_id alone works; unknown or mismatched ids are rejected", async () => {
    const db = fixtureDb();
    expect((await call(db, "create_quote_draft", { customer_id: ID.bob, line_items: [{ service: "Mowing", quantity: 1, unit_price: null }] })).isError).toBe(false);
    const missing = await call(db, "create_quote_draft", { lead_id: ID.missing, line_items: [{ service: "x", quantity: 1, unit_price: null }] });
    expect(missing).toMatchObject({ isError: true, body: { error: "lead_id not found" } });
    const mismatch = await call(db, "create_quote_draft", { lead_id: ID.leadMaria, customer_id: ID.bob, line_items: [{ service: "x", quantity: 1, unit_price: null }] });
    expect(mismatch.isError).toBe(true);
    expect(db.tables.agent_drafts).toHaveLength(1);
  });

  it("create_message_draft: saves pending_owner and is not sent", async () => {
    const db = fixtureDb();
    const before = snapshot(db);
    const { isError, body } = await call(db, "create_message_draft", { customer_id: ID.maria, channel: "text", body: "Hi Maria, can we plow Thursday?" });
    expect(isError).toBe(false);
    expect(body).toMatchObject({ status: "pending_owner", sent: false, payload: { channel: "text", warnings: [] } });
    expect(db.tables.agent_drafts[0]).toMatchObject({ kind: "message", customer_id: ID.maria, status: "pending_owner" });
    expect(snapshot(db)).toBe(before);
    const noEmail = await call(db, "create_message_draft", { lead_id: ID.leadBob, channel: "email", subject: "Hi", body: "Hello" });
    expect(noEmail.body.payload.warnings).toEqual(["customer has no email address on file"]);
  });

  it("list_drafts: newest first, status filter", async () => {
    const db = fixtureDb({
      agent_drafts: [
        { id: "e1111111-1111-4111-8111-111111111111", created_at: "2026-11-01T00:00:00Z", kind: "quote", lead_id: null, customer_id: ID.maria, payload: {}, status: "approved", decided_at: "2026-11-02T00:00:00Z" },
        { id: "e2222222-2222-4222-8222-222222222222", created_at: "2026-11-05T00:00:00Z", kind: "message", lead_id: null, customer_id: null, payload: { customer_name: "Deleted Person" }, status: "pending_owner", decided_at: null },
      ],
    });
    const all = await call(db, "list_drafts");
    expect(all.body.drafts.map((d: Json) => d.customer_name)).toEqual(["Deleted Person", "Maria Lopez"]);
    const pending = await call(db, "list_drafts", { status: "pending_owner" });
    expect(pending.body.drafts).toHaveLength(1);
  });
});

describe("input validation (every tool)", () => {
  const bad: [string, unknown][] = [
    ["list_leads", { status: "hot" }],
    ["list_leads", { limit: 101 }],
    ["list_leads", { stale_days: -1 }],
    ["get_lead", { id: "not-a-uuid" }],
    ["get_lead", {}],
    ["list_customers", { search: "" }],
    ["list_customers", { limit: 0 }],
    ["get_customer", { id: 42 }],
    ["get_schedule", { from: "2026-12-01" }],
    ["get_schedule", { from: "2026-12-10", to: "2026-12-01" }],
    ["get_schedule", { from: "2026-12-01", to: "2027-01-01" }],
    ["get_schedule", { from: "2026-02-30", to: "2026-03-01" }],
    ["get_schedule", { from: "0001-01-01", to: "9999-12-31" }],
    ["get_schedule", { from: "9999-12-30", to: "9999-12-31" }],
    ["list_crew", { extra: true }],
    ["list_snow_pushes", { month: "2026-13" }],
    ["list_snow_pushes", { customer_id: "x" }],
    ["get_price_sheet", { anything: 1 }],
    ["create_quote_draft", { line_items: [{ service: "x", quantity: 1, unit_price: null }] }],
    ["create_quote_draft", { lead_id: ID.leadMaria, line_items: [] }],
    ["create_quote_draft", { lead_id: ID.leadMaria, line_items: [{ service: "x", quantity: 0, unit_price: 1 }] }],
    ["create_quote_draft", { lead_id: ID.leadMaria, line_items: [{ service: "x", quantity: 1, unit_price: -5 }] }],
    ["create_quote_draft", { lead_id: ID.leadMaria, line_items: [{ service: "x", quantity: 1 }] }],
    ["create_message_draft", { customer_id: ID.maria, channel: "carrier pigeon", body: "hi" }],
    ["create_message_draft", { customer_id: ID.maria, channel: "text", body: "" }],
    ["create_message_draft", { channel: "text", body: "hi" }],
    ["create_message_draft", { customer_id: ID.maria, channel: "text", subject: "x", body: "hi" }],
    ["list_drafts", { status: "sent" }],
  ];
  it.each(bad)("%s rejects %j", async (tool, args) => {
    const db = fixtureDb();
    const started = Date.now();
    const { isError, body } = await call(db, tool, args);
    expect(isError).toBe(true);
    expect(body.error).toBe("invalid input");
    expect(db.tables.agent_drafts).toHaveLength(0);
    expect(db.tables.agent_action_log.at(-1)).toMatchObject({ tool, ok: false, error: "invalid_input" });
    expect(db.tables.agent_action_log).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("every tool is covered by a validation case", () => {
    expect(new Set(bad.map(([t]) => t))).toEqual(new Set(TOOLS.map((t) => t.name)));
  });

  it("unknown tool is an error and is logged", async () => {
    const db = fixtureDb();
    expect((await call(db, "delete_everything")).isError).toBe(true);
    expect(db.tables.agent_action_log.at(-1)).toMatchObject({ tool: "delete_everything", ok: false, error: "unknown_tool" });
  });
});

describe("100-row cap", () => {
  const many = (n: number, f: (i: number) => Json) => Array.from({ length: n }, (_, i) => f(i));
  const uuid = (i: number) => `f${String(i).padStart(7, "0")}-0000-4000-8000-000000000000`;
  const big = () =>
    fixtureDb({
      customers: many(150, (i) => ({ id: uuid(i), name: `Cust ${String(i).padStart(3, "0")}`, created_at: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`, address: "x", phone: null, email: null, notes: null })),
      leads: many(150, (i) => ({ id: uuid(1000 + i), customer_id: uuid(i), created_at: `2026-01-02T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`, source: "web", status: "new", requested_service_ids: [], preferred_days: [], utm: {} })),
      jobs: many(150, (i) => ({ id: uuid(2000 + i), customer_id: uuid(i), quote_id: null, status: "booked", start_at: `2026-12-02T15:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`, end_at: null })),
      profiles: many(150, (i) => ({ id: uuid(3000 + i), role: "crew", name: `Crew ${i}`, removed_at: null, paused: false, max_hours_week: 40 })),
      snow_customers: [{ id: ID.snowMaria, customer_id: ID.maria, per_push_price: 40 }],
      snow_pushes: many(150, (i) => ({ id: uuid(4000 + i), snow_customer_id: ID.snowMaria, pushed_at: `2026-11-0${(i % 9) + 1}T12:00:00Z`, price: 40 })),
      price_sheet: many(150, (i) => ({ service: `Service ${String(i).padStart(3, "0")}`, agent_can_quote: "no" })),
      agent_drafts: many(150, (i) => ({ id: uuid(5000 + i), kind: "quote", customer_id: null, lead_id: null, payload: {}, status: "pending_owner", created_at: `2026-11-01T00:00:00Z` })),
    });
  const cases: [string, unknown, string][] = [
    ["list_leads", { limit: 100 }, "leads"],
    ["list_leads", { stale_days: 0, limit: 100 }, "leads"],
    ["list_customers", { limit: 100 }, "customers"],
    ["list_customers", { search: "Cust", limit: 100 }, "customers"],
    ["get_schedule", { from: "2026-12-02", to: "2026-12-02" }, "jobs"],
    ["list_crew", {}, "crew"],
    ["list_snow_pushes", {}, "pushes"],
    ["get_price_sheet", {}, "rows"],
    ["list_drafts", {}, "drafts"],
  ];
  it("get_lead history and get_customer jobs are capped at 100", async () => {
    const db = fixtureDb({
      customer_interactions: many(150, (i) => ({ customer_id: ID.maria, talked_on: `2026-0${(i % 9) + 1}-1${i % 10}`, category: "x", status: "open" })),
      jobs: many(150, (i) => ({ id: uuid(6000 + i), customer_id: ID.maria, quote_id: null, status: "done", created_at: `2026-06-01T00:00:${String(i % 60).padStart(2, "0")}Z` })),
    });
    const lead = await call(db, "get_lead", { id: ID.leadMaria });
    expect(lead.body.history).toHaveLength(MAX_ROWS);
    expect(lead.body.history_truncated).toBe(true);
    const cust = await call(db, "get_customer", { id: ID.maria });
    expect(cust.body.jobs).toHaveLength(MAX_ROWS);
    expect(cust.body.jobs_truncated).toBe(true);
  });

  it.each(cases)("%s %j returns at most 100 rows and says it was truncated", async (tool, args, key) => {
    const db = big();
    // Stay under the rate limit across the cases sharing one db.
    const { isError, body } = await call(db, tool, args);
    expect(isError).toBe(false);
    expect(body[key]).toHaveLength(MAX_ROWS);
    expect(body.truncated).toBe(true);
  });
});

describe("action log and rate limit", () => {
  it("logs ids and counts only, never customer records", async () => {
    const db = fixtureDb();
    await call(db, "list_customers", { search: "Maria Lopez" });
    await call(db, "create_message_draft", { customer_id: ID.maria, channel: "text", body: "Secret body text" });
    const raw = JSON.stringify(db.tables.agent_action_log);
    expect(raw).not.toContain("Maria");
    expect(raw).not.toContain("Secret body text");
    expect(db.tables.agent_action_log[0]).toMatchObject({ tool: "list_customers", input_summary: { search_length: 11, limit: null }, row_count: 1, ok: true });
    expect(db.tables.agent_action_log[1].input_summary).toEqual({ lead_id: null, customer_id: ID.maria, channel: "text", body_length: 16 });
  });

  it(`refuses the call after ${CALLS_PER_MINUTE} calls in the last minute (counted in the log)`, async () => {
    const recent = Array.from({ length: CALLS_PER_MINUTE }, () => ({ tool: "list_crew", input_summary: {}, ok: true, created_at: new Date(NOW.getTime() - 30_000).toISOString() }));
    const db = fixtureDb({ agent_action_log: recent });
    const r = await call(db, "list_crew");
    expect(r.isError).toBe(true);
    expect(r.body.error).toMatch(/rate limited/);
    expect(db.tables.agent_action_log.at(-1)).toMatchObject({ ok: false, error: "rate_limited" });
    // Calls older than a minute don't count.
    const old = recent.map((x) => ({ ...x, created_at: new Date(NOW.getTime() - 61_000).toISOString() }));
    expect((await call(fixtureDb({ agent_action_log: old }), "list_crew")).isError).toBe(false);
  });

  it("calls arriving together can't race past the limit (the log row is written before counting)", async () => {
    const recent = Array.from({ length: CALLS_PER_MINUTE - 1 }, () => ({ tool: "list_crew", input_summary: {}, ok: true, created_at: new Date(NOW.getTime() - 30_000).toISOString() }));
    const db = fixtureDb({ agent_action_log: recent });
    const results = await Promise.all(Array.from({ length: 20 }, () => call(db, "list_crew")));
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect(results.filter((r) => r.isError && /rate limited/.test(r.body.error))).toHaveLength(19);
    // Still exactly one log row per call.
    expect(db.tables.agent_action_log).toHaveLength(CALLS_PER_MINUTE - 1 + 20);
  });

  it("refuses to run a tool when the call can't be logged", async () => {
    const db = fixtureDb();
    const from = db.from.bind(db);
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) =>
      t === "agent_action_log" ? { insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: "down" } }) }) }) } : from(t as never);
    const r = await call(db, "create_message_draft", { customer_id: ID.maria, channel: "text", body: "hi" });
    expect(r.isError).toBe(true);
    expect(db.tables.agent_drafts).toHaveLength(0);
  });

  it("a database error is a generic tool error and is logged", async () => {
    const db = fixtureDb();
    const from = db.from.bind(db);
    // Break one table: every query on it returns an error.
    (db as unknown as { from: (t: string) => unknown }).from = (t: string) =>
      t === "leads" ? { select: () => ({ order: () => ({ limit: async () => ({ data: null, error: { message: "boom" } }) }) }) } : from(t as never);
    const r = await call(db, "list_leads");
    expect(r).toMatchObject({ isError: true, body: { error: "the tool failed; try again later" } });
    expect(r.raw).not.toContain("boom");
    expect(db.tables.agent_action_log.at(-1)).toMatchObject({ tool: "list_leads", ok: false, error: "database_error" });
  });
});
