/**
 * The agent tools behind /api/mcp: eight read tools and three draft tools.
 *
 * Read only + drafts only. Nothing here sends, schedules, charges, refunds, updates or deletes; the
 * only write is an insert into `agent_drafts` with status `pending_owner`.
 *
 * Every tool: validates input with a strict zod schema, returns at most MAX_ROWS rows, returns plain
 * JSON, and projects each row field by field. Customer data is limited to what a scheduler needs
 * (name, address, phone, services, notes). Never returned: email addresses, payment / Stripe data,
 * quote costs and margins, crew pay, unsubscribe and respond tokens, photo paths.
 */
import { z } from "zod";
import type { Db } from "@/lib/ops/types";
import { addDays, localDate, localTime, zonedToUtc } from "@/lib/scheduler/time";
import { SNOW_SETTINGS_ID, type AssignmentStatus } from "@/lib/db/types";
import { MAX_ROWS, PAGE, ToolInputError, cap, likeEscape, must, selectIn, unique } from "./db";

export type ToolContext = { now: Date };
export type ToolOutput = { result: unknown; rowCount?: number; draftId?: string };

export type ToolDef = {
  name: string;
  description: string;
  readOnly: boolean;
  input: z.ZodType;
  /** What goes in agent_action_log.input_summary: ids, filters and counts only. */
  summarize(input: unknown): Record<string, unknown>;
  run(db: Db, input: unknown, ctx: ToolContext): Promise<ToolOutput>;
};

function defineTool<S extends z.ZodType>(def: {
  name: string;
  description: string;
  readOnly: boolean;
  input: S;
  summarize(input: z.infer<S>): Record<string, unknown>;
  run(db: Db, input: z.infer<S>, ctx: ToolContext): Promise<ToolOutput>;
}): ToolDef {
  return def as unknown as ToolDef;
}

// ---------- shared schema pieces ----------

const id = z.uuid();
const limit = z.number().int().min(1).max(MAX_ROWS).optional().describe(`Max rows (1-${MAX_ROWS}, default 50).`);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD")
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), "not a real date")
  .refine((s) => s >= "2000-01-01" && s <= "2100-12-31", "date must be between 2000 and 2100");
const LEAD_STATUSES = ["new", "quoting", "quoted", "won", "lost", "spam"] as const;
const DRAFT_STATUSES = ["pending_owner", "approved", "rejected"] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Assignment statuses that hold a crew member on a job (a swap_offered row is only a candidate). */
const HOLDING: AssignmentStatus[] = ["offered", "accepted", "drop_requested"];
/** Quote lines that are real work (crew_jobs uses the same rule). */
const BILLED_ITEM = (status: string) => !["declined", "referred", "needs_owner"].includes(status);

const DAY_MS = 86_400_000;
/** A local "YYYY-MM-DD" as an instant (noon local, so day arithmetic never trips on DST). */
const dateInstant = (d: string) => zonedToUtc(d, "12:00").toISOString();
const maxIso = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;
const clip = (s: string | null, n: number) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
/** Message kinds whose text carries payment links (Stripe invoice URL, /quote/pay link, card link). */
const PAYMENT_KINDS = new Set(["quote"]);
/**
 * What the agent may see of a stored message. Quote / payment messages: nothing (their bodies are
 * Stripe invoice and pay links). Everything else: subject and body with every link removed, since a
 * link in a message we sent can be a payment link.
 */
function messageText(m: { kind: string; subject: string | null; body: string | null }) {
  if (PAYMENT_KINDS.has(m.kind) || /stripe|\/quote\/pay\b/i.test(`${m.subject ?? ""} ${m.body ?? ""}`)) {
    return { subject: null, body: null, text_withheld: "payment message" };
  }
  const strip = (t: string | null) => (t ? t.replace(URL_RE, "[link removed]") : t);
  return { subject: strip(m.subject), body: clip(strip(m.body), 500) };
}

// ---------- shared lookups ----------

type CustomerRow = { id: string; name: string; address: string | null; phone: string | null; notes: string | null; email: string | null };

/** The scheduler view of a customer. `has_email` instead of the address itself. */
function customerOut(c: CustomerRow, services?: string[]) {
  return {
    id: c.id,
    name: c.name,
    address: c.address,
    phone: c.phone,
    has_email: !!c.email,
    notes: c.notes,
    ...(services ? { services } : {}),
  };
}

async function customersById(db: Db, ids: string[]): Promise<Map<string, CustomerRow>> {
  const rows = await selectIn<CustomerRow>(db, "customers", ids, (c) =>
    db.from("customers").select("id, name, address, phone, notes, email").in("id", c).order("id"),
  );
  return new Map(rows.map((r) => [r.id, r]));
}

async function serviceNames(db: Db): Promise<Map<string, string>> {
  const rows = must("services", await db.from("services").select("id, name"));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** quote_id -> billed line descriptions. */
async function quoteLines(db: Db, quoteIds: string[]): Promise<Map<string, string[]>> {
  const items = await selectIn<{ quote_id: string; description: string; status: string; sort_order: number }>(
    db,
    "quote_items",
    quoteIds,
    (c) => db.from("quote_items").select("quote_id, description, status, sort_order").in("quote_id", c).order("id"),
  );
  const out = new Map<string, string[]>();
  for (const it of items.filter((i) => BILLED_ITEM(i.status)).sort((a, b) => a.sort_order - b.sort_order)) {
    out.set(it.quote_id, [...(out.get(it.quote_id) ?? []), it.description]);
  }
  return out;
}

type Recurring =
  | { service: "snow removal"; active: boolean; per_push_price: number | null; notes: string | null }
  | { service: "mowing"; active: boolean; frequency: string; price: number; notes: string | null };

/** customer_id -> services they have had (accepted quotes) plus recurring snow / mowing. */
async function customerServices(db: Db, customerIds: string[]) {
  const quotes = await selectIn<{ id: string; customer_id: string; status: string }>(db, "quotes", customerIds, (c) =>
    db.from("quotes").select("id, customer_id, status").in("customer_id", c).order("id").eq("status", "accepted"),
  );
  const lines = await quoteLines(db, quotes.map((q) => q.id));
  const snow = await selectIn<{ customer_id: string; active: boolean; per_push_price: number | null; notes: string | null }>(
    db,
    "snow_customers",
    customerIds,
    (c) => db.from("snow_customers").select("customer_id, active, per_push_price, notes").in("customer_id", c).order("id"),
  );
  const mow = await selectIn<{ customer_id: string; active: boolean; frequency: string; price: number; notes: string | null }>(
    db,
    "mow_customers",
    customerIds,
    (c) => db.from("mow_customers").select("customer_id, active, frequency, price, notes").in("customer_id", c).order("id"),
  );
  const out = new Map<string, { services: string[]; recurring: Recurring[] }>();
  const get = (cid: string) => {
    let v = out.get(cid);
    if (!v) out.set(cid, (v = { services: [], recurring: [] }));
    return v;
  };
  for (const q of quotes) get(q.customer_id).services.push(...(lines.get(q.id) ?? []));
  for (const s of snow) {
    get(s.customer_id).recurring.push({ service: "snow removal", active: s.active, per_push_price: s.per_push_price, notes: s.notes });
    if (s.active) get(s.customer_id).services.push("Snow removal (per push)");
  }
  for (const m of mow) {
    get(m.customer_id).recurring.push({ service: "mowing", active: m.active, frequency: m.frequency, price: m.price, notes: m.notes });
    if (m.active) get(m.customer_id).services.push(`Mowing (${m.frequency})`);
  }
  out.forEach((v) => (v.services = unique(v.services)));
  return out;
}

type LeadRow = {
  id: string;
  created_at: string;
  customer_id: string;
  source: string;
  status: string;
  requested_service_ids: string[];
  custom_request: string | null;
  preferred_days: number[];
  door_rep: string | null;
  utm: Record<string, unknown> | null;
};
const LEAD_COLS = "id, created_at, customer_id, source, status, requested_service_ids, custom_request, preferred_days, door_rep, utm";

/**
 * Last contact per lead: the latest of the lead coming in, a quote for it being sent, a logged
 * conversation with the customer, or a message to the customer that was actually sent.
 * (Conversations and messages are kept per customer, so a customer's leads share them.)
 */
async function lastContacts(db: Db, leads: LeadRow[]): Promise<Map<string, string>> {
  const custIds = leads.map((l) => l.customer_id);
  const quotes = await selectIn<{ lead_id: string; sent_at: string | null }>(db, "quotes", leads.map((l) => l.id), (c) =>
    db.from("quotes").select("lead_id, sent_at").in("lead_id", c).order("id"),
  );
  const talks = await selectIn<{ customer_id: string; talked_on: string }>(db, "customer_interactions", custIds, (c) =>
    db.from("customer_interactions").select("customer_id, talked_on").in("customer_id", c).order("id"),
  );
  const msgs = await selectIn<{ customer_id: string; sent_at: string | null }>(db, "messages", custIds, (c) =>
    db.from("messages").select("customer_id, sent_at").in("customer_id", c).order("id").eq("status", "sent"),
  );
  const byCustomer = new Map<string, string[]>();
  const push = (k: string, v: string | null) => v && byCustomer.set(k, [...(byCustomer.get(k) ?? []), v]);
  for (const t of talks) push(t.customer_id, dateInstant(t.talked_on));
  for (const m of msgs) push(m.customer_id, m.sent_at);
  const byLead = new Map<string, string[]>();
  for (const q of quotes) if (q.sent_at) byLead.set(q.lead_id, [...(byLead.get(q.lead_id) ?? []), q.sent_at]);
  return new Map(
    leads.map((l) => [l.id, maxIso([l.created_at, ...(byLead.get(l.id) ?? []), ...(byCustomer.get(l.customer_id) ?? [])])!]),
  );
}

function leadOut(l: LeadRow, names: Map<string, string>, customer: CustomerRow | undefined, last: string | undefined, now: Date) {
  const wants = typeof l.utm?.content === "string" ? /wants (\d{4}-\d{2}-\d{2})/.exec(l.utm.content)?.[1] ?? null : null;
  return {
    id: l.id,
    created_at: l.created_at,
    status: l.status,
    source: l.source,
    door_rep: l.door_rep,
    requested_services: l.requested_service_ids.map((s) => names.get(s) ?? "unknown service"),
    custom_request: l.custom_request,
    preferred_days: l.preferred_days.map((d) => WEEKDAYS[d]),
    wants_date: wants,
    customer: customer ? customerOut(customer) : null,
    last_contact_at: last ?? null,
    days_since_contact: last ? Math.floor((now.getTime() - Date.parse(last)) / DAY_MS) : null,
  };
}

/** A lead or customer the agent named, checked to exist and to agree with each other. */
async function resolveTarget(db: Db, input: { lead_id?: string; customer_id?: string }) {
  let customerId = input.customer_id ?? null;
  if (input.lead_id) {
    const lead = must("leads", await db.from("leads").select("id, customer_id").eq("id", input.lead_id).maybeSingle());
    if (!lead) throw new ToolInputError("lead_id not found");
    if (customerId && customerId !== lead.customer_id) throw new ToolInputError("lead_id belongs to a different customer than customer_id");
    customerId = lead.customer_id;
  }
  if (!customerId) throw new ToolInputError("give lead_id or customer_id");
  const customer = must("customers", await db.from("customers").select("id, name, address, phone, notes, email").eq("id", customerId).maybeSingle());
  if (!customer) throw new ToolInputError("customer_id not found");
  return { lead_id: input.lead_id ?? null, customer: customer as CustomerRow };
}

const target = {
  lead_id: id.optional().describe("The lead this is for. Give this or customer_id (or both)."),
  customer_id: id.optional().describe("The customer this is for. Give this or lead_id (or both)."),
};
const needsTarget = (v: { lead_id?: string; customer_id?: string }) => !!(v.lead_id || v.customer_id);

// ---------- read tools ----------

const listLeads = defineTool({
  name: "list_leads",
  description:
    "Leads (quote requests, including /door bookings: source 'door'), newest first, with the customer's name, address and phone, " +
    "the services asked for, and when the customer was last contacted. stale_days returns only leads with no contact in that many days " +
    "(contact = the lead coming in, a quote sent, a logged conversation, or a message actually sent).",
  readOnly: true,
  input: z
    .object({
      status: z.enum(LEAD_STATUSES).optional(),
      stale_days: z.number().int().min(0).max(3650).optional(),
      limit,
    })
    .strict(),
  summarize: (i) => ({ status: i.status ?? null, stale_days: i.stale_days ?? null, limit: i.limit ?? null }),
  async run(db, i, { now }) {
    const want = i.limit ?? 50;
    // With stale_days, look further back than `limit` since most recent leads are rarely stale.
    const SCAN = 500;
    let q = db.from("leads").select(LEAD_COLS).order("created_at", { ascending: false });
    if (i.status) q = q.eq("status", i.status);
    const leads = must("leads", await q.limit(i.stale_days === undefined ? want + 1 : SCAN)) as unknown as LeadRow[];
    const last = await lastContacts(db, leads);
    let picked = leads;
    if (i.stale_days !== undefined) {
      const cutoff = now.getTime() - i.stale_days * DAY_MS;
      picked = leads.filter((l) => Date.parse(last.get(l.id)!) <= cutoff);
    }
    const { rows, truncated } = cap(picked, want);
    const [names, customers] = await Promise.all([serviceNames(db), customersById(db, rows.map((l) => l.customer_id))]);
    const out = rows.map((l) => leadOut(l, names, customers.get(l.customer_id), last.get(l.id), now));
    return {
      result: {
        count: out.length,
        truncated,
        ...(i.stale_days !== undefined ? { scanned: leads.length, scan_limited: leads.length === SCAN } : {}),
        leads: out,
      },
      rowCount: out.length,
    };
  },
});

const getLead = defineTool({
  name: "get_lead",
  description:
    "One lead with its customer, quotes (line items and prices), and history: quotes sent or accepted, conversations the owner logged, " +
    "messages to the customer, and agent drafts. History is per customer, so it can include other leads of the same customer.",
  readOnly: true,
  input: z.object({ id }).strict(),
  summarize: (i) => ({ id: i.id }),
  async run(db, i, { now }) {
    const lead = must("leads", await db.from("leads").select(LEAD_COLS).eq("id", i.id).maybeSingle()) as unknown as LeadRow | null;
    if (!lead) throw new ToolInputError("lead not found");
    const [names, customers, last, svc] = await Promise.all([
      serviceNames(db),
      customersById(db, [lead.customer_id]),
      lastContacts(db, [lead]),
      customerServices(db, [lead.customer_id]),
    ]);
    const quotes = must(
      "quotes",
      await db
        .from("quotes")
        .select("id, created_at, status, price_total, sent_at, accepted_at, expires_at")
        .eq("lead_id", lead.id)
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS),
    );
    const items = await selectIn<{ quote_id: string; description: string; price: number | null; status: string; sort_order: number }>(
      db,
      "quote_items",
      quotes.map((q) => q.id),
      (c) => db.from("quote_items").select("quote_id, description, price, status, sort_order").in("quote_id", c).order("id"),
    );
    const talks = must(
      "customer_interactions",
      await db
        .from("customer_interactions")
        .select("talked_on, category, price, notes, follow_up_on, status")
        .eq("customer_id", lead.customer_id)
        .order("talked_on", { ascending: false })
        .limit(MAX_ROWS),
    );
    const msgs = must(
      "messages",
      await db
        .from("messages")
        .select("created_at, channel, kind, status, subject, body, sent_at")
        .eq("customer_id", lead.customer_id)
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS),
    );
    const drafts = must(
      "agent_drafts",
      await db.from("agent_drafts").select("id, created_at, kind, status, lead_id").eq("customer_id", lead.customer_id).order("created_at", { ascending: false }).limit(MAX_ROWS),
    );

    type Ev = { at: string; type: string } & Record<string, unknown>;
    const history: Ev[] = [{ at: lead.created_at, type: "lead_created", lead_id: lead.id, source: lead.source }];
    for (const q of quotes) {
      if (q.sent_at) history.push({ at: q.sent_at, type: "quote_sent", quote_id: q.id });
      if (q.accepted_at) history.push({ at: q.accepted_at, type: "quote_accepted", quote_id: q.id });
    }
    for (const t of talks)
      history.push({ at: dateInstant(t.talked_on), type: "conversation", date: t.talked_on, about: t.category, price_given: t.price, notes: t.notes, follow_up_on: t.follow_up_on, status: t.status });
    for (const m of msgs) history.push({ at: m.sent_at ?? m.created_at, type: `message_${m.status}`, channel: m.channel, kind: m.kind, ...messageText(m) });
    for (const d of drafts) history.push({ at: d.created_at, type: "agent_draft", draft_id: d.id, kind: d.kind, status: d.status });
    history.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const h = cap(history);

    return {
      result: {
        lead: leadOut(lead, names, customers.get(lead.customer_id), last.get(lead.id), now),
        customer_services: svc.get(lead.customer_id)?.services ?? [],
        quotes: quotes.map((q) => ({
          id: q.id,
          created_at: q.created_at,
          status: q.status,
          total: q.price_total,
          sent_at: q.sent_at,
          accepted_at: q.accepted_at,
          expires_at: q.expires_at,
          items: items
            .filter((it) => it.quote_id === q.id)
            .sort((a, b) => a.sort_order - b.sort_order)
            .map((it) => ({ description: it.description, price: it.price, status: it.status })),
        })),
        history: h.rows,
        history_truncated: h.truncated,
      },
      rowCount: 1,
    };
  },
});

const listCustomers = defineTool({
  name: "list_customers",
  description:
    "Customers matching a name, address or phone (any part; phone matches digits whatever the formatting). " +
    "Without search, the newest customers. Each has name, address, phone, notes and services.",
  readOnly: true,
  input: z.object({ search: z.string().trim().min(1).max(100).optional(), limit }).strict(),
  summarize: (i) => ({ search_length: i.search?.length ?? null, limit: i.limit ?? null }),
  async run(db, i) {
    const want = i.limit ?? 50;
    const COLS = "id, name, address, phone, notes, email, created_at";
    type C = CustomerRow & { created_at: string };
    let found: C[];
    if (!i.search) {
      found = must("customers", await db.from("customers").select(COLS).order("created_at", { ascending: false }).limit(want + 1)) as C[];
    } else {
      const text = `%${likeEscape(i.search)}%`;
      const digits = i.search.replace(/\D/g, "");
      const queries = [
        db.from("customers").select(COLS).ilike("name", text).limit(MAX_ROWS + 1),
        db.from("customers").select(COLS).ilike("address", text).limit(MAX_ROWS + 1),
      ];
      // A phone-looking search ("440 555-0101", "5550101") matches the digits in a row, whatever the
      // phone's formatting. The LIKE only narrows candidates; the digit check below decides.
      const phoneLike = digits.length >= 3 && /^[\d\s().+-]+$/.test(i.search);
      if (phoneLike) queries.push(db.from("customers").select(COLS).ilike("phone", `%${digits.split("").join("%")}%`).limit(PAGE));
      else queries.push(db.from("customers").select(COLS).ilike("phone", text).limit(MAX_ROWS + 1));
      const byId = new Map<string, C>();
      const results = await Promise.all(queries);
      for (let n = 0; n < results.length; n++) {
        for (const c of must("customers", results[n]) as C[]) {
          if (n === 2 && phoneLike && !(c.phone ?? "").replace(/\D/g, "").includes(digits)) continue;
          byId.set(c.id, c);
        }
      }
      found = Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
    }
    const { rows, truncated } = cap(found, want);
    const svc = await customerServices(db, rows.map((c) => c.id));
    const out = rows.map((c) => customerOut(c, svc.get(c.id)?.services ?? []));
    return { result: { count: out.length, truncated, customers: out }, rowCount: out.length };
  },
});

const getCustomer = defineTool({
  name: "get_customer",
  description:
    "One customer: name, address, phone, notes, services (one-off and recurring snow / mowing), their leads, " +
    "jobs (newest first, with services and status), and conversations the owner logged.",
  readOnly: true,
  input: z.object({ id }).strict(),
  summarize: (i) => ({ id: i.id }),
  async run(db, i) {
    const c = (await customersById(db, [i.id])).get(i.id);
    if (!c) throw new ToolInputError("customer not found");
    const svc = (await customerServices(db, [c.id])).get(c.id) ?? { services: [], recurring: [] };
    const leads = must("leads", await db.from("leads").select("id, created_at, status, source").eq("customer_id", c.id).order("created_at", { ascending: false }).limit(MAX_ROWS));
    const jobs = must(
      "jobs",
      await db
        .from("jobs")
        .select("id, quote_id, status, start_at, end_at, completed_at, notes, created_at")
        .eq("customer_id", c.id)
        .order("created_at", { ascending: false })
        .limit(MAX_ROWS + 1),
    );
    const j = cap(jobs);
    const lines = await quoteLines(db, unique(j.rows.map((x) => x.quote_id)));
    const talks = must(
      "customer_interactions",
      await db.from("customer_interactions").select("talked_on, category, price, notes, follow_up_on, status").eq("customer_id", c.id).order("talked_on", { ascending: false }).limit(MAX_ROWS),
    );
    return {
      result: {
        customer: customerOut(c, svc.services),
        recurring: svc.recurring,
        leads: leads.map((l) => ({ id: l.id, created_at: l.created_at, status: l.status, source: l.source })),
        jobs: j.rows.map((x) => ({
          id: x.id,
          status: x.status,
          start_at: x.start_at,
          end_at: x.end_at,
          completed_at: x.completed_at,
          services: x.quote_id ? lines.get(x.quote_id) ?? [] : [],
          notes: x.notes,
        })),
        jobs_truncated: j.truncated,
        conversations: talks.map((t) => ({ date: t.talked_on, about: t.category, price_given: t.price, notes: t.notes, follow_up_on: t.follow_up_on, status: t.status })),
      },
      rowCount: 1,
    };
  },
});

const MAX_SCHEDULE_DAYS = 31;
const getSchedule = defineTool({
  name: "get_schedule",
  description:
    `Jobs starting between two local dates (America/New_York, inclusive, at most ${MAX_SCHEDULE_DAYS} days), oldest first, ` +
    "with customer address and phone, services, and the crew on each job. Cancelled jobs are left out. " +
    "owners_working = the owners do the job themselves.",
  readOnly: true,
  input: z
    .object({ from: isoDate.describe("First day, YYYY-MM-DD"), to: isoDate.describe("Last day, YYYY-MM-DD") })
    .strict()
    .refine((v) => v.to >= v.from, { message: "to must be on or after from", path: ["to"] })
    .refine((v) => (Date.parse(`${v.to}T00:00:00Z`) - Date.parse(`${v.from}T00:00:00Z`)) / DAY_MS + 1 <= MAX_SCHEDULE_DAYS, { message: `range is more than ${MAX_SCHEDULE_DAYS} days`, path: ["to"] }),
  summarize: (i) => ({ from: i.from, to: i.to }),
  async run(db, i) {
    const start = zonedToUtc(i.from, "00:00").toISOString();
    const endExclusive = zonedToUtc(addDays(i.to, 1), "00:00").getTime();
    const jobs = must(
      "jobs",
      await db
        .from("jobs")
        .select("id, quote_id, customer_id, status, start_at, end_at, est_minutes, crew_size, weather_hold, owners_working, notes")
        .gte("start_at", start)
        .lte("start_at", new Date(endExclusive - 1).toISOString())
        .neq("status", "cancelled")
        .order("start_at", { ascending: true })
        .limit(MAX_ROWS + 1),
    );
    const { rows, truncated } = cap(jobs);
    const [customers, lines] = await Promise.all([customersById(db, rows.map((j) => j.customer_id)), quoteLines(db, unique(rows.map((j) => j.quote_id)))]);
    const assigns = await selectIn<{ job_id: string; crew_id: string; status: string }>(db, "job_assignments", rows.map((j) => j.id), (c) =>
      db.from("job_assignments").select("job_id, crew_id, status").in("job_id", c).order("id").in("status", HOLDING),
    );
    const crew = await selectIn<{ id: string; name: string }>(db, "profiles", assigns.map((a) => a.crew_id), (c) => db.from("profiles").select("id, name").in("id", c).order("id"));
    const crewName = new Map(crew.map((p) => [p.id, p.name]));
    const out = rows.map((j) => {
      const c = customers.get(j.customer_id);
      const s = j.start_at ? new Date(j.start_at) : null;
      return {
        id: j.id,
        status: j.status,
        date: s ? localDate(s) : null,
        start_time: s ? localTime(s) : null,
        end_time: j.end_at ? localTime(new Date(j.end_at)) : null,
        start_at: j.start_at,
        end_at: j.end_at,
        est_minutes: j.est_minutes,
        crew_size: j.crew_size,
        weather_hold: j.weather_hold,
        owners_working: j.owners_working,
        customer: c ? { id: c.id, name: c.name, address: c.address, phone: c.phone } : null,
        services: j.quote_id ? lines.get(j.quote_id) ?? [] : [],
        notes: j.notes,
        crew: assigns
          .filter((a) => a.job_id === j.id)
          .map((a) => ({ id: a.crew_id, name: crewName.get(a.crew_id) ?? null, status: a.status === "accepted" ? "confirmed" : a.status })),
      };
    });
    return { result: { from: i.from, to: i.to, count: out.length, truncated, jobs: out }, rowCount: out.length };
  },
});

const listCrew = defineTool({
  name: "list_crew",
  description:
    "Active crew members with their weekly hours (several blocks per day allowed; times are local HH:MM) and their time off / " +
    "extra days from today on (only status 'approved' counts for scheduling). The owners' own hours are not kept in the app.",
  readOnly: true,
  input: z.object({}).strict(),
  summarize: () => ({}),
  async run(db, _i, { now }) {
    const today = localDate(now);
    const people = must(
      "profiles",
      await db.from("profiles").select("id, name, paused, max_hours_week").eq("role", "crew").is("removed_at", null).order("name").limit(MAX_ROWS + 1),
    );
    const { rows, truncated } = cap(people);
    const ids = rows.map((p) => p.id);
    const hours = await selectIn<{ crew_id: string; weekday: number; start_time: string; end_time: string }>(db, "crew_availability", ids, (c) =>
      db.from("crew_availability").select("crew_id, weekday, start_time, end_time").in("crew_id", c).order("id"),
    );
    const exc = await selectIn<{ crew_id: string; date_from: string; date_to: string; start_time: string | null; end_time: string | null; kind: string; status: string; note: string | null }>(
      db,
      "crew_exceptions",
      ids,
      (c) => db.from("crew_exceptions").select("crew_id, date_from, date_to, start_time, end_time, kind, status, note").in("crew_id", c).order("id").gte("date_to", today),
    );
    const out = rows.map((p) => ({
      id: p.id,
      name: p.name,
      paused: p.paused,
      max_hours_week: p.max_hours_week,
      weekly_hours: hours
        .filter((h) => h.crew_id === p.id)
        .sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time))
        .map((h) => ({ day: WEEKDAYS[h.weekday], start: h.start_time, end: h.end_time })),
      exceptions: exc
        .filter((e) => e.crew_id === p.id)
        .sort((a, b) => a.date_from.localeCompare(b.date_from))
        .map((e) => ({
          kind: e.kind === "off" ? "time_off" : "extra_day",
          status: e.status,
          from: e.date_from,
          to: e.date_to,
          start: e.start_time,
          end: e.end_time,
          whole_day: e.start_time === null,
          note: e.note,
        })),
    }));
    return { result: { today, count: out.length, truncated, crew: out }, rowCount: out.length };
  },
});

const listSnowPushes = defineTool({
  name: "list_snow_pushes",
  description:
    "Snow pushes (one per plow visit), newest first, with date and price, plus a count and total per customer. " +
    "Filter by customer_id and/or month (YYYY-MM, local time).",
  readOnly: true,
  input: z
    .object({
      customer_id: id.optional(),
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "expected YYYY-MM").optional(),
    })
    .strict(),
  summarize: (i) => ({ customer_id: i.customer_id ?? null, month: i.month ?? null }),
  async run(db, i) {
    const SCAN = PAGE; // one PostgREST page; scan_limited says when there were more
    let scIds: string[] | null = null;
    if (i.customer_id) {
      const sc = must("snow_customers", await db.from("snow_customers").select("id").eq("customer_id", i.customer_id));
      scIds = sc.map((s) => s.id);
      if (scIds.length === 0) return { result: { count: 0, truncated: false, pushes: [], per_customer: [], note: "not a snow customer" }, rowCount: 0 };
    }
    let q = db.from("snow_pushes").select("id, snow_customer_id, pushed_at, price").order("pushed_at", { ascending: false });
    if (scIds) q = q.in("snow_customer_id", scIds);
    if (i.month) {
      const first = `${i.month}-01`;
      const next = addDays(`${i.month}-28`, 7).slice(0, 7) + "-01";
      q = q.gte("pushed_at", zonedToUtc(first, "00:00").toISOString()).lte("pushed_at", new Date(zonedToUtc(next, "00:00").getTime() - 1).toISOString());
    }
    const pushes = must("snow_pushes", await q.limit(SCAN));
    const scs = await selectIn<{ id: string; customer_id: string; per_push_price: number | null }>(db, "snow_customers", pushes.map((p) => p.snow_customer_id), (c) =>
      db.from("snow_customers").select("id, customer_id, per_push_price").in("id", c).order("id"),
    );
    const scById = new Map(scs.map((s) => [s.id, s]));
    const settings = must("snow_settings", await db.from("snow_settings").select("default_per_push").eq("id", SNOW_SETTINGS_ID).maybeSingle());
    const customers = await customersById(db, scs.map((s) => s.customer_id));
    // Same fallback as monthly billing (lib/snow/billing.ts): push price, else the customer's, else the default.
    const priced = pushes.map((p) => {
      const sc = scById.get(p.snow_customer_id);
      const price = p.price ?? sc?.per_push_price ?? settings?.default_per_push ?? null;
      const cid = sc?.customer_id ?? null;
      return { id: p.id, date: localDate(new Date(p.pushed_at)), pushed_at: p.pushed_at, customer_id: cid, customer_name: cid ? customers.get(cid)?.name ?? null : null, price };
    });
    const per = new Map<string, { customer_id: string; name: string | null; pushes: number; total: number }>();
    for (const p of priced) {
      if (!p.customer_id) continue;
      const v = per.get(p.customer_id) ?? { customer_id: p.customer_id, name: p.customer_name, pushes: 0, total: 0 };
      v.pushes += 1;
      v.total = Math.round((v.total + (p.price ?? 0)) * 100) / 100;
      per.set(p.customer_id, v);
    }
    const list = cap(priced);
    const perCustomer = cap(Array.from(per.values()).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")));
    return {
      result: {
        count: list.rows.length,
        truncated: list.truncated,
        scanned: pushes.length,
        scan_limited: pushes.length === SCAN,
        pushes: list.rows,
        per_customer: perCustomer.rows,
        per_customer_truncated: perCustomer.truncated,
      },
      rowCount: list.rows.length,
    };
  },
});

const getPriceSheet = defineTool({
  name: "get_price_sheet",
  description:
    "The owner's price sheet: per service, what a price is per, small / medium / large prices, minimum charge, add-on price, and " +
    "agent_can_quote (yes = you may price it; ask_first = leave the price null for the owner unless told otherwise; no = never price it).",
  readOnly: true,
  input: z.object({}).strict(),
  summarize: () => ({}),
  async run(db) {
    const rows = must(
      "price_sheet",
      await db
        .from("price_sheet")
        .select("service, priced_per, small_price, medium_price, large_price, minimum_charge, addon_price, agent_can_quote, notes")
        .order("service")
        .limit(MAX_ROWS + 1),
    );
    const { rows: out, truncated } = cap(
      rows.map((r) => ({
        service: r.service,
        priced_per: r.priced_per,
        small_price: r.small_price,
        medium_price: r.medium_price,
        large_price: r.large_price,
        minimum_charge: r.minimum_charge,
        addon_price: r.addon_price,
        agent_can_quote: r.agent_can_quote,
        notes: r.notes,
      })),
    );
    return { result: out.length === 0 ? { rows: [], note: "price sheet not filled in yet" } : { count: out.length, truncated, rows: out }, rowCount: out.length };
  },
});

// ---------- draft tools (insert into agent_drafts only; nothing is sent) ----------

const createQuoteDraft = defineTool({
  name: "create_quote_draft",
  description:
    "Save a quote draft for the owner to review (status pending_owner). It is NOT sent to the customer. " +
    "unit_price null means 'owner to price'. Check get_price_sheet first: don't price services marked ask_first or no.",
  readOnly: false,
  input: z
    .object({
      ...target,
      line_items: z
        .array(
          z
            .object({
              service: z.string().trim().min(1).max(200),
              quantity: z.number().positive().max(10_000),
              unit_price: z.number().min(0).max(100_000).nullable(),
            })
            .strict(),
        )
        .min(1)
        .max(50),
      notes: z.string().trim().max(2000).optional(),
    })
    .strict()
    .refine(needsTarget, { message: "give lead_id or customer_id" }),
  summarize: (i) => ({ lead_id: i.lead_id ?? null, customer_id: i.customer_id ?? null, line_items: i.line_items.length, unpriced: i.line_items.filter((l) => l.unit_price === null).length }),
  async run(db, i) {
    const t = await resolveTarget(db, i);
    const sheet = must("price_sheet", await db.from("price_sheet").select("service, agent_can_quote"));
    const rule = new Map(sheet.map((r) => [r.service.trim().toLowerCase(), r.agent_can_quote]));
    const warnings: string[] = [];
    const lines = i.line_items.map((l) => {
      const r = rule.get(l.service.toLowerCase());
      if (l.unit_price !== null && (r === "no" || r === "ask_first"))
        warnings.push(`price sheet says agent_can_quote=${r} for "${l.service}" but a price was given; the owner will check it`);
      return { ...l, line_total: l.unit_price === null ? null : Math.round(l.unit_price * l.quantity * 100) / 100 };
    });
    const priced = lines.filter((l) => l.line_total !== null);
    const payload = {
      customer_name: t.customer.name,
      line_items: lines,
      priced_total: Math.round(priced.reduce((s, l) => s + (l.line_total ?? 0), 0) * 100) / 100,
      unpriced_items: lines.length - priced.length,
      notes: i.notes ?? null,
      warnings,
    };
    const draft = must(
      "agent_drafts",
      await db
        .from("agent_drafts")
        .insert({ kind: "quote", lead_id: t.lead_id, customer_id: t.customer.id, payload, status: "pending_owner" })
        .select("id, status, created_at")
        .single(),
    );
    return { result: { draft_id: draft.id, status: draft.status, created_at: draft.created_at, sent: false, payload }, draftId: draft.id, rowCount: 1 };
  },
});

const createMessageDraft = defineTool({
  name: "create_message_draft",
  description:
    "Save a text or email to a customer as a draft for the owner to review (status pending_owner). It is NOT sent. " +
    "The owner reads it and sends it themselves.",
  readOnly: false,
  input: z
    .object({
      ...target,
      channel: z.enum(["text", "email"]),
      subject: z.string().trim().min(1).max(200).optional().describe("Email only."),
      body: z.string().trim().min(1).max(5000),
    })
    .strict()
    .refine(needsTarget, { message: "give lead_id or customer_id" })
    .refine((v) => v.channel === "email" || v.subject === undefined, { message: "subject is for email only", path: ["subject"] }),
  summarize: (i) => ({ lead_id: i.lead_id ?? null, customer_id: i.customer_id ?? null, channel: i.channel, body_length: i.body.length }),
  async run(db, i) {
    const t = await resolveTarget(db, i);
    const warnings: string[] = [];
    if (i.channel === "text" && !t.customer.phone) warnings.push("customer has no phone number on file");
    if (i.channel === "email" && !t.customer.email) warnings.push("customer has no email address on file");
    if (i.channel === "text" && i.body.length > 480) warnings.push("long for a text message (over 480 characters)");
    const payload = { customer_name: t.customer.name, channel: i.channel, subject: i.subject ?? null, body: i.body, warnings };
    const draft = must(
      "agent_drafts",
      await db
        .from("agent_drafts")
        .insert({ kind: "message", lead_id: t.lead_id, customer_id: t.customer.id, payload, status: "pending_owner" })
        .select("id, status, created_at")
        .single(),
    );
    return { result: { draft_id: draft.id, status: draft.status, created_at: draft.created_at, sent: false, payload }, draftId: draft.id, rowCount: 1 };
  },
});

const listDrafts = defineTool({
  name: "list_drafts",
  description: "Agent drafts, newest first, so you can see what is still waiting for the owner. Filter by status (default: all).",
  readOnly: true,
  input: z.object({ status: z.enum(DRAFT_STATUSES).optional() }).strict(),
  summarize: (i) => ({ status: i.status ?? null }),
  async run(db, i) {
    let q = db.from("agent_drafts").select("id, created_at, kind, lead_id, customer_id, payload, status, decided_at").order("created_at", { ascending: false });
    if (i.status) q = q.eq("status", i.status);
    const { rows, truncated } = cap(must("agent_drafts", await q.limit(MAX_ROWS + 1)));
    const customers = await customersById(db, rows.map((d) => d.customer_id).filter((x): x is string => !!x));
    const out = rows.map((d) => ({
      id: d.id,
      created_at: d.created_at,
      kind: d.kind,
      status: d.status,
      decided_at: d.decided_at,
      lead_id: d.lead_id,
      customer_id: d.customer_id,
      customer_name: (d.customer_id && customers.get(d.customer_id)?.name) ?? (d.payload as { customer_name?: string }).customer_name ?? null,
      payload: d.payload,
    }));
    return { result: { count: out.length, truncated, drafts: out }, rowCount: out.length };
  },
});

export const TOOLS: ToolDef[] = [
  listLeads,
  getLead,
  listCustomers,
  getCustomer,
  getSchedule,
  listCrew,
  listSnowPushes,
  getPriceSheet,
  createQuoteDraft,
  createMessageDraft,
  listDrafts,
];
