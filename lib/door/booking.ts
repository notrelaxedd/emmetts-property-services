/**
 * `/door` on the server: what the phone needs to show (services with door prices, free times) and the
 * booking itself. Plain Node (relative imports), service-role `Db`.
 *
 * A booking writes the chain a normal job leaves behind, then holds the time:
 *   customer → lead (`source: door`, `won`, the rep) → quote (`accepted`) → one line per service
 *   (door price, or `needs_owner` when the size has no price) → job → on the calendar at the picked time
 *   (`proposed`), with the usual "Call <customer> to confirm" card for the owner.
 * Nothing is emailed to the crew or the customer from here.
 */
import type { DoorSettings, DoorSize, Job, Lead, Service } from "../db/types";
import { doorAddress, doorDayLabel } from "../door-schema";
import { scheduleJobAt } from "../ops/booking";
import { upsertCustomer } from "../ops/customers";
import { slotMinutes } from "../ops/jobs";
import { getSettings } from "../ops/settings";
import { check, one } from "../ops/types";
import type { Db } from "../ops/types";
import { moneyRound } from "../pricing";
import type { Interval } from "../scheduler/types";
import { addDays, localDate, zonedToUtc } from "../scheduler/time";
import { doorMinutes, doorMinutesBySize, doorPriceFor, doorTotal } from "./pricing";
import type { DoorBookingData } from "./schema";
import { doorDays, slotInterval, slotProblem, timeLabel, type DoorDay } from "./slots";

export const DOOR_SOURCE = "door";
export const DOOR_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";
/** Calendar length of an "Other" line until the owner sets it. */
const OTHER_MINUTES = 60;

/** Used when the settings row is missing (migration not applied yet): nothing is bookable. */
const NO_SETTINGS: Pick<DoorSettings, "hours" | "slot_step" | "days_ahead"> = { hours: {}, slot_step: 30, days_ahead: 14 };

export type DoorServiceOption = {
  slug: string;
  name: string;
  prices: Service["door_prices"];
  minutes: Record<DoorSize, number>;
};

export async function loadDoorSettings(db: Db): Promise<Pick<DoorSettings, "hours" | "slot_step" | "days_ahead">> {
  const row = check(await db.from("door_settings").select("hours, slot_step, days_ahead").eq("id", DOOR_SETTINGS_ID).maybeSingle(), "doorSettings");
  return row ?? NO_SETTINGS;
}

/** Services a rep can sell: active and not hidden from the door, in sort order. */
export async function loadDoorOptions(db: Db): Promise<DoorServiceOption[]> {
  const rows =
    check(
      await db
        .from("services")
        .select("slug, name, door_prices, minutes_rule")
        .eq("active", true)
        .eq("door_enabled", true)
        .order("sort_order", { ascending: true }),
      "doorOptions",
    ) ?? [];
  return rows.map((r) => ({ slug: r.slug, name: r.name, prices: r.door_prices ?? {}, minutes: doorMinutesBySize(r.minutes_rule) }));
}

/** Everything on the calendar between two instants: any job with a time that is not cancelled. */
export async function loadBusy(db: Db, from: Date, to: Date): Promise<Interval[]> {
  const rows =
    check(
      await db
        .from("jobs")
        .select("start_at, end_at")
        .neq("status", "cancelled")
        // Range filters never match null, so jobs without a time drop out here.
        .lte("start_at", to.toISOString())
        .gte("end_at", from.toISOString()),
      "doorBusy",
    ) ?? [];
  return rows
    .map((r) => ({ start: Date.parse(r.start_at as string), end: Date.parse(r.end_at as string) }))
    .filter((iv) => iv.start < to.getTime() && iv.end > from.getTime());
}

/** The days a rep can offer for a job of `minutes`, read from the live calendar. */
export async function loadDoorDays(db: Db, minutes: number, now = new Date()): Promise<DoorDay[]> {
  const settings = await loadDoorSettings(db);
  const today = localDate(now);
  const busy = await loadBusy(db, zonedToUtc(today, "00:00"), zonedToUtc(addDays(today, settings.days_ahead + 1), "00:00"));
  return doorDays({ now, hours: settings.hours, slotStep: settings.slot_step, daysAhead: settings.days_ahead, minutes: slotMinutes(minutes), busy });
}

export type DoorBookingResult =
  | { ok: true; summary: string; total: string; when: string; held: boolean }
  /** `taken`: the time went while the rep was filling the form in; show the fresh times. */
  | { ok: false; reason: string; field?: "rep" | "services" | "time"; taken?: boolean };

type Line = { service: Pick<Service, "id" | "name" | "default_crew_size"> | null; description: string; minutes: number; price: number | null; crew: number };

/** Books the job and holds the time. Returns `ok: false` (writing nothing) when a check fails; THROWS on a database error. */
export async function createDoorBooking(db: Db, data: DoorBookingData, opts: { siteUrl: string; now?: Date }): Promise<DoorBookingResult> {
  const now = opts.now ?? new Date();

  const rep = check(await db.from("sales_reps").select("id, name").eq("id", data.rep).is("removed_at", null).maybeSingle(), "door(rep)");
  if (!rep) return { ok: false, field: "rep", reason: "Pick your name. Not on the list? Ask Caden or Emmett to add you." };

  let services: Pick<Service, "id" | "slug" | "name" | "default_crew_size" | "minutes_rule" | "door_prices">[] = [];
  if (data.services.length > 0) {
    const rows =
      check(
        await db
          .from("services")
          .select("id, slug, name, default_crew_size, minutes_rule, door_prices")
          .eq("active", true)
          .eq("door_enabled", true)
          .in("slug", data.services),
        "door(services)",
      ) ?? [];
    // Keep the order the rep picked them in.
    services = data.services.map((slug) => rows.find((r) => r.slug === slug)).filter((r): r is (typeof rows)[number] => !!r);
  }
  if (services.length === 0 && data.other === "") return { ok: false, field: "services", reason: "Those services aren't available right now." };

  const lines: Line[] = services.map((s) => ({
    service: s,
    description: s.name,
    minutes: doorMinutes(s.minutes_rule, data.size),
    price: doorPriceFor(s.door_prices, data.size),
    crew: Math.max(1, s.default_crew_size),
  }));
  if (data.other !== "") lines.push({ service: null, description: data.other, minutes: OTHER_MINUTES, price: null, crew: 1 });

  const estMinutes = lines.reduce((sum, l) => sum + l.minutes, 0);
  const length = slotMinutes(estMinutes);
  const crewSize = Math.max(1, ...lines.map((l) => l.crew));

  // The same check the phone ran, against the calendar as it is now.
  const settings = await loadDoorSettings(db);
  const slot = slotInterval(data.date, data.time, length);
  const busy = await loadBusy(db, new Date(slot.start), new Date(slot.end));
  const problem = slotProblem({ now, hours: settings.hours, minutes: length, busy, date: data.date, time: data.time });
  if (problem) return { ok: false, field: "time", reason: problem, taken: true };

  const total = doorTotal(lines.map((l) => l.price));
  const when = `${doorDayLabel(data.date)} at ${timeLabel(data.time)}`;
  const address = doorAddress(data);
  const wants = lines.map((l) => l.description).join(", ");
  const note = `Door booking by ${rep.name}: ${wants} on ${when} (${data.date}) at ${address}. ${data.size} lawn, quoted ${total.text}.`;

  const customer = await upsertCustomer(db, { name: data.name, phone: data.phone, address });
  // upsertCustomer never overwrites existing notes, so add the booking line on top of what's there.
  const notes = customer.notes?.trim() ? `${note}\n${customer.notes.trim()}` : note;
  const noted = await db.from("customers").update({ notes }).eq("id", customer.id);
  if (noted.error) console.error(`[door] notes update failed (${customer.id}):`, noted.error.message);

  const app = await getSettings(db);
  const nowIso = now.toISOString();
  const leadRow: Partial<Lead> = {
    customer_id: customer.id,
    source: DOOR_SOURCE,
    utm: { source: DOOR_SOURCE, medium: "rep", content: `booked ${data.date} ${data.time}` },
    requested_service_ids: services.map((s) => s.id),
    custom_request: data.other || null,
    preferred_days: [],
    photo_paths: [],
    status: "won",
    flyer_worker_id: null,
    door_rep: rep.name,
    sales_rep_id: rep.id,
  };
  const lead = one(await db.from("leads").insert(leadRow).select("id").single(), "door(lead)");

  let job: Job;
  try {
    const labor = moneyRound(lines.reduce((sum, l) => sum + app.default_wage * (l.minutes / 60) * l.crew, 0));
    const quote = one(
      await db
        .from("quotes")
        .insert({
          lead_id: lead.id,
          customer_id: customer.id,
          status: "accepted",
          price_total: total.known,
          labor_total: labor,
          fee_total: 0,
          profit_total: moneyRound(total.known - labor),
          margin: app.margin,
          wage: app.default_wage,
          payment_method: null,
          accepted_at: nowIso,
          paid_at: null,
          rationale:
            total.unpriced > 0
              ? `Booked at the door by ${rep.name} for ${when}. ${total.unpriced} line${total.unpriced === 1 ? "" : "s"} still need${total.unpriced === 1 ? "s" : ""} your price.`
              : `Booked at the door by ${rep.name} for ${when} at the door prices (${data.size} lawn).`,
        })
        .select("id")
        .single(),
      "door(quote)",
    );
    check(
      await db.from("quote_items").insert(
        lines.map((l, i) => ({
          quote_id: quote.id,
          service_id: l.service?.id ?? null,
          description: l.description,
          is_custom: l.service === null,
          crew_size: l.crew,
          est_hours: Math.round((l.minutes / 60) * 100) / 100,
          price: l.price,
          status: l.price === null ? ("needs_owner" as const) : ("priced" as const),
          partner_note: null,
          ai_summary: null,
          sort_order: i,
        })),
      ),
      "door(items)",
    );
    // Not `ensureJobForQuote`: that waits for a priced line, and the time is held even when every line needs the owner's price.
    job = one(
      await db
        .from("jobs")
        .insert({
          quote_id: quote.id,
          customer_id: customer.id,
          status: "unscheduled",
          start_at: null,
          end_at: null,
          est_minutes: estMinutes,
          crew_size: crewSize,
          paid: false,
          paid_at: null,
          weather_hold: false,
          deadline: null,
          completion_photo_paths: [],
        })
        .select("*")
        .single(),
      "door(job)",
    );
  } catch (e) {
    // No transactions through PostgREST: undo by hand. The lead takes its quote, lines and job with it.
    await db.from("leads").delete().eq("id", lead.id);
    throw e;
  }

  const summary = `${data.name}, ${data.street}: ${wants}.`;
  try {
    await scheduleJobAt(db, job.id, new Date(slot.start), new Date(slot.end), { actor: `${rep.name} (door)`, siteUrl: opts.siteUrl, notify: false });
    return { ok: true, summary, total: total.text, when, held: true };
  } catch (e) {
    // The sale is saved; only the hold failed. It waits on the schedule's "Needs a day" rail.
    console.error(`[door] job ${job.id} saved but not placed:`, e instanceof Error ? e.message : e);
    return { ok: true, summary, total: total.text, when, held: false };
  }
}
