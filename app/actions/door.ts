"use server";

import { headers } from "next/headers";
import { createDoorBooking, loadDoorDays, type DoorBookingResult } from "@/lib/door/booking";
import { lookupDoorLawn, type DoorLawn } from "@/lib/door/lawn";
import { doorBookingSchema, doorKnockSchema, firstIssue, type DoorBookingInput, type DoorKnockInput } from "@/lib/door/schema";
import type { DoorDay } from "@/lib/door/slots";
import { clientIpFrom, createRateLimiter, doorRateLimiter } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const OFFLINE = "Booking isn't set up right now. Text the job to Caden or Emmett instead.";

/** Looking at the calendar is cheap, but the page has no sign-in: cap it per phone. */
const slotsLimiter = createRateLimiter({ limit: 120, windowMs: 10 * 60 * 1000 });

function siteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
  return raw.replace(/\/$/, "");
}

/**
 * Step 3 of `/door`: the days and start times for a job of `minutes`, straight from the calendar.
 * A time already taken comes back `free: false`. Only free / booked is sent, never whose job it is.
 */
export async function getDoorDays(minutes: number): Promise<{ ok: true; days: DoorDay[] } | { ok: false; reason: string }> {
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, reason: OFFLINE };
  if (!slotsLimiter.hit(clientIpFrom(headers())).ok) return { ok: false, reason: "Too many refreshes. Wait a minute and try again." };
  const length = Number.isFinite(minutes) ? Math.min(Math.max(Math.round(minutes), 15), 12 * 60) : 60;
  try {
    return { ok: true, days: await loadDoorDays(db, length) };
  } catch (e) {
    console.error("[door] slots failed:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "Couldn't load the schedule. Check your signal and try again." };
  }
}

/**
 * Step 1 of `/door`: the lawn size at the typed address, from county parcel records. `lawn: null` means the
 * address isn't on file (or the lookup failed) and the rep picks the size by hand. Only the size and turf
 * area are sent, never the owner.
 */
export async function getDoorLawn(street: string, city: string): Promise<{ lawn: DoorLawn | null }> {
  const db = getSupabaseAdmin();
  if (!db || typeof street !== "string" || typeof city !== "string" || street.length > 200 || city.length > 100) return { lawn: null };
  if (!slotsLimiter.hit(clientIpFrom(headers())).ok) return { lawn: null };
  try {
    return { lawn: await lookupDoorLawn(db, street, city) };
  } catch (e) {
    console.error("[door] lawn lookup failed:", e instanceof Error ? e.message : e);
    return { lawn: null };
  }
}

/**
 * A rep books a homeowner at the door for a real day and time. The time is checked against the
 * calendar again here, so two reps can't sell the same slot; the job goes on the calendar and the owner
 * gets the usual "Call to confirm" card. Service role; Node runtime.
 */
export async function bookDoorJob(input: DoorBookingInput): Promise<DoorBookingResult> {
  const parsed = doorBookingSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: firstIssue(parsed.error) };
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, reason: OFFLINE };
  if (!doorRateLimiter.hit(clientIpFrom(headers())).ok) {
    return { ok: false, reason: "Too many bookings in a few minutes. Wait a bit, or text the job to Caden or Emmett." };
  }
  try {
    return await createDoorBooking(db, parsed.data, { siteUrl: siteUrl() });
  } catch (e) {
    console.error("[door] booking failed:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "That didn't save. Try again, or text the job to Caden or Emmett." };
  }
}

/** "No answer" / "End of sale / No sale": the door is logged against the rep. Nothing else happens. */
export async function logDoorKnock(input: DoorKnockInput): Promise<{ ok: true } | { ok: false; reason: string }> {
  const parsed = doorKnockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, reason: firstIssue(parsed.error) };
  const db = getSupabaseAdmin();
  if (!db) return { ok: false, reason: OFFLINE };
  if (!slotsLimiter.hit(clientIpFrom(headers())).ok) return { ok: false, reason: "Too many taps. Wait a minute and try again." };
  const d = parsed.data;
  try {
    const rep = await db.from("sales_reps").select("id").eq("id", d.rep).is("removed_at", null).maybeSingle();
    if (rep.error) throw new Error(rep.error.message);
    if (!rep.data) return { ok: false, reason: "Pick your name. Not on the list? Ask Caden or Emmett to add you." };
    const saved = await db.from("door_knocks").insert({ sales_rep_id: d.rep, outcome: d.outcome, address: d.address || null, step: d.step });
    if (saved.error) throw new Error(saved.error.message);
    return { ok: true };
  } catch (e) {
    console.error("[door] knock failed:", e instanceof Error ? e.message : e);
    return { ok: false, reason: "That didn't save. Check your signal and try again." };
  }
}
