import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ draftMessage: vi.fn() }));
vi.mock("../ai/claude", () => ({ draftMessage: m.draftMessage }));

import type { Service } from "../db/types";
import { customerRow, fakeDb, jobRow, settingsRow } from "../ops/test-utils";
import { crew, weekdays } from "../scheduler/fixtures";
import { zonedToUtc } from "../scheduler/time";
import { createDoorBooking, DOOR_SETTINGS_ID, loadDoorDays, loadDoorOptions } from "./booking";
import { doorBookingSchema } from "./schema";

const T = "2026-01-01T00:00:00.000Z";
const REP = "0b7c2f1e-4a5d-4c3b-9e8f-1a2b3c4d5e6f";
// Saturday noon. Monday 2026-12-07 is bookable 3:30–5:30 pm.
const NOW = zonedToUtc("2026-12-05", "12:00");
const ctx = { siteUrl: "https://x.test", now: NOW };

const service = (slug: string, name: string, over: Partial<Service> = {}): Service => ({
  id: `svc-${slug}`, created_at: T, updated_at: T, slug, name, active: true, auto_quote: true, default_crew_size: 1,
  minutes_rule: { base: 25, per_acre: 50, tree_cover: { none: 1, light: 1, medium: 1, heavy: 1 } }, seasonal: "all", sort_order: 0,
  door_enabled: true, door_prices: {}, ...over,
});

function world() {
  return fakeDb({
    settings: [settingsRow({ default_wage: 15 })],
    profiles: [crew("A", "Ann Lee", { email: "ann@example.test" })],
    crew_availability: [...weekdays("A")],
    sales_reps: [{ id: REP, created_at: T, updated_at: T, name: "Addy", phone: null, commission_rate: 0.2, removed_at: null }],
    services: [
      service("lawn-mowing", "Weekly Mowing", { sort_order: 20, door_prices: { small: 40, medium: 40, large: 40, xl: 40 } }),
      service("leaf-removal", "Leaf Blowing & Removal", { sort_order: 80, door_prices: { small: 30, medium: 40, large: 50 } }),
      service("mulching", "Mulching", { sort_order: 40 }),
      service("snow-removal", "Snow Removal", { sort_order: 100, door_enabled: false }),
    ],
    door_settings: [
      {
        id: DOOR_SETTINGS_ID, created_at: T, updated_at: T, slot_step: 30, days_ahead: 7,
        hours: { "0": { start: "07:00", end: "17:30" }, "1": { start: "15:30", end: "17:30" }, "6": { start: "07:00", end: "17:30" } },
      },
    ],
  });
}

const booking = (over: Record<string, unknown> = {}) =>
  doorBookingSchema.parse({
    rep: REP, name: "Pat Smith", phone: "(440) 555-0100", street: "1 Lake Rd", city: "Rocky River", size: "large",
    services: ["lawn-mowing", "leaf-removal"], date: "2026-12-07", time: "16:00", ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  m.draftMessage.mockRejectedValue(new Error("AI off in tests"));
});

describe("loadDoorOptions", () => {
  it("lists the services reps can sell, in order, with their door prices", async () => {
    const options = await loadDoorOptions(world());
    expect(options.map((o) => o.slug)).toEqual(["lawn-mowing", "mulching", "leaf-removal"]); // snow is hidden from the door
    expect(options[0].prices).toEqual({ small: 40, medium: 40, large: 40, xl: 40 });
    expect(options[0].minutes.small).toBeLessThan(options[0].minutes.xl);
  });
});

describe("createDoorBooking", () => {
  it("books the job at the door prices and holds the time on the calendar", async () => {
    const db = world();
    const res = await createDoorBooking(db, booking(), ctx);
    expect(res).toMatchObject({ ok: true, total: "$90", when: "Mon, Dec 7 at 4:00 pm", held: true });

    expect(db.tables.customers[0]).toMatchObject({ name: "Pat Smith", phone: "4405550100", address: "1 Lake Rd, Rocky River, OH 44116" });
    expect(String(db.tables.customers[0].notes)).toMatch(/^Door booking by Addy: Weekly Mowing, Leaf Blowing & Removal on Mon, Dec 7 at 4:00 pm/);
    expect(db.tables.leads[0]).toMatchObject({ source: "door", status: "won", sales_rep_id: REP, door_rep: "Addy" });
    expect(db.tables.quotes[0]).toMatchObject({ status: "accepted", price_total: 90, fee_total: 0, payment_method: null });
    expect(db.tables.quote_items.map((i) => [i.description, i.price, i.status])).toEqual([
      ["Weekly Mowing", 40, "priced"],
      ["Leaf Blowing & Removal", 50, "priced"],
    ]);

    const job = db.tables.jobs[0];
    const start = zonedToUtc("2026-12-07", "16:00");
    expect(job).toMatchObject({ status: "proposed", start_at: start.toISOString(), paid: false, schedule_reason: "Placed by Addy (door)" });
    expect(Date.parse(String(job.end_at)) - start.getTime()).toBe(Number(job.est_minutes) * 60_000);
    // The owner gets the usual call card; the crew is asked in the app but nobody is emailed.
    expect(db.tables.approvals[0]).toMatchObject({ kind: "booking", ref_id: job.id, status: "pending" });
    expect((db.tables.job_assignments ?? []).every((a) => !a.notified_at)).toBe(true);
  });

  it("refuses a time another rep just took, and then shows it as booked", async () => {
    const db = world();
    expect((await createDoorBooking(db, booking(), ctx)).ok).toBe(true);
    const second = await createDoorBooking(db, booking({ name: "Sam Jones", phone: "4405550111", street: "2 Lake Rd", time: "16:30" }), ctx);
    expect(second).toMatchObject({ ok: false, taken: true, field: "time" });
    expect(db.tables.jobs).toHaveLength(1);
    expect(db.tables.leads).toHaveLength(1);

    const mon = (await loadDoorDays(db, 60, NOW)).find((d) => d.date === "2026-12-07");
    expect(mon?.slots.find((s) => s.time === "16:00")?.free).toBe(false);
  });

  it("still holds the time when a service has no price for that size, leaving the line for the owner", async () => {
    const db = world();
    const res = await createDoorBooking(db, booking({ size: "xl", services: ["leaf-removal", "mulching"], other: "Haul the old swing set" }), ctx);
    expect(res).toMatchObject({ ok: true, total: "Quote on site", held: true });
    expect(db.tables.quotes[0]).toMatchObject({ status: "accepted", price_total: 0 });
    expect(db.tables.quote_items.map((i) => [i.description, i.price, i.status, i.is_custom])).toEqual([
      ["Leaf Blowing & Removal", null, "needs_owner", false],
      ["Mulching", null, "needs_owner", false],
      ["Haul the old swing set", null, "needs_owner", true],
    ]);
    expect(db.tables.jobs[0]).toMatchObject({ status: "proposed" });
  });

  it("refuses times outside the bookable hours, a removed rep and hidden services, writing nothing", async () => {
    const db = world();
    expect(await createDoorBooking(db, booking({ time: "09:00" }), ctx)).toMatchObject({ ok: false, field: "time" });
    expect(await createDoorBooking(db, booking({ date: "2026-12-08" }), ctx)).toMatchObject({ ok: false, field: "time" }); // closed Tuesday
    expect(await createDoorBooking(db, booking({ services: ["snow-removal"] }), ctx)).toMatchObject({ ok: false, field: "services" });
    db.tables.sales_reps[0].removed_at = T;
    expect(await createDoorBooking(db, booking(), ctx)).toMatchObject({ ok: false, field: "rep" });
    expect(db.tables.leads ?? []).toHaveLength(0);
    expect(db.tables.jobs ?? []).toHaveLength(0);
  });

  it("is blocked by any job already on the calendar, but not by a cancelled one", async () => {
    const db = world();
    const start = zonedToUtc("2026-12-07", "15:30").toISOString();
    const end = zonedToUtc("2026-12-07", "16:30").toISOString();
    db.tables.customers = [customerRow({ id: "c0" })];
    db.tables.jobs = [jobRow({ id: "j0", customer_id: "c0", status: "booked", start_at: start, end_at: end })];
    expect(await createDoorBooking(db, booking(), ctx)).toMatchObject({ ok: false, taken: true });
    db.tables.jobs[0].status = "cancelled";
    expect(await createDoorBooking(db, booking(), ctx)).toMatchObject({ ok: true, held: true });
  });
});
