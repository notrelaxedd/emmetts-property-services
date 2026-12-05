"use server";

import { cookies, headers } from "next/headers";
import { z } from "zod";
import { loadDoorServices } from "@/components/quote/services-data";
import { measureProperty } from "@/lib/ai/claude";
import { PROPERTY_MEASURE_MODEL } from "@/lib/ai/client";
import type { PropertyItem } from "@/lib/ai/schemas";
import { recordHangerBooking } from "@/lib/canvass/hanger-events";
import { HANGER_COOKIE } from "@/lib/canvass/hangers";
import { opsConfig } from "@/lib/config";
import type { Lead } from "@/lib/db/types";
import { geocode, haversineMiles } from "@/lib/geo";
import { findHouse } from "@/lib/instant-quote/house";
import { FRAME_FEET, FRAME_SQFT, fetchAerial } from "@/lib/instant-quote/imagery";
import {
  clampMeasurements,
  explainLine,
  formatLinePrice,
  priceLines,
  type InstantLine,
  type PropertyMeasurements,
} from "@/lib/instant-quote/pricing";
import { getWebsiteConfig } from "@/lib/instant-quote/settings";
import { enqueueTask, upsertCustomer } from "@/lib/ops";
import { normalizePhone } from "@/lib/ops/phone";
import { flyerWorkerIdFor } from "@/lib/quote-submit";
import { clientIpFrom, instantLocateLimiter, instantQuoteLimiter, quoteRateLimiter } from "@/lib/rate-limit";
import { localDate } from "@/lib/scheduler/time";
import { siteConfig } from "@/lib/site-config";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * The website's instant quote, in three public steps (no login; service role; Node runtime):
 *   1. locateAddress     typed address → a spot on the map (skipped when Google autocomplete gave one)
 *   2. getInstantQuote   that spot + the services picked → measured from the aerial photo and priced
 *   3. claimInstantQuote name + phone → customer + lead, exactly like the quote form makes
 * Prices come from /admin/website's rates. Nothing is sent to the visitor from here.
 */

/** Further than this from the service-area centre and we don't measure: it would only cost money. */
const MAX_MILES = 40;
/** A measurement of the same spot newer than this is reused instead of paying to measure again. */
const REUSE_DAYS = 30;
const MEASURE_TIMEOUT_MS = 45_000;
const SQFT_PER_ACRE = 43_560;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

const callUs = `Call or text us at ${siteConfig.phone.display} and we'll sort it out.`;
const OUT_OF_AREA = `That address is outside the area we serve right now. If we've got that wrong, ${callUs.charAt(0).toLowerCase()}${callUs.slice(1)}`;

const inArea = (lat: number, lng: number) => haversineMiles({ lat, lng }, opsConfig.defaultBase) <= MAX_MILES;
/** ~1 m: close enough to call two lookups the same spot. */
const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

// ---------- 1. address → spot ----------

/** The lot's outline as [lng, lat] corners (county parcel map), or null when we have none. */
export type LotOutline = [number, number][] | null;

export type LocateResult = { ok: true; lat: number; lng: number; address: string; lot: LotOutline } | { ok: false; error: string };

export async function locateAddress(input: { address: string }): Promise<LocateResult> {
  const address = typeof input?.address === "string" ? input.address.trim().slice(0, 300) : "";
  if (address.length < 5) return { ok: false, error: "Type your street address, like 123 Main St, Rocky River." };
  if (!instantLocateLimiter.hit(clientIpFrom(headers())).ok) {
    return { ok: false, error: `That's a lot of lookups. Give it a few minutes, or ${callUs.charAt(0).toLowerCase()}${callUs.slice(1)}` };
  }

  // The site's geocoder, or the free Census one when none is set.
  const provider = opsConfig.geocoder !== "none" ? opsConfig.geocoder : "census";
  // People leave the state off; the Census geocoder needs it.
  const tries = /\b(OH|Ohio)\b|\b\d{5}\b/i.test(address) ? [address] : [address, `${address}, OH`];
  try {
    for (const q of tries) {
      const hit = await geocode(q, { provider });
      if (!hit) continue;
      if (!inArea(hit.lat, hit.lng)) return { ok: false, error: OUT_OF_AREA };
      // Geocoders answer with a point on the street; move it onto the roof.
      const house = await findHouse({ lat: hit.lat, lng: hit.lng, address });
      return { ok: true, lat: house.lat, lng: house.lng, address: tidyAddress(hit.formatted) || address, lot: house.lot };
    }
  } catch (e) {
    console.error("[instant-quote] geocode failed:", e instanceof Error ? e.message : e);
    return { ok: false, error: `We couldn't look that address up just now. Try again, or ${callUs.charAt(0).toLowerCase()}${callUs.slice(1)}` };
  }
  return { ok: false, error: "We couldn't find that address. Add the city and ZIP and try again." };
}

/**
 * Autocomplete already gave the browser a spot, but it can sit at the curb too: move it onto the roof.
 * Never fails: when nothing better is found it answers with the spot it was given.
 */
export async function centerOnHouse(input: { lat: number; lng: number; address: string }): Promise<{ lat: number; lng: number; lot: LotOutline }> {
  const lat = Number(input?.lat);
  const lng = Number(input?.lng);
  const address = typeof input?.address === "string" ? input.address.trim().slice(0, 300) : "";
  const given = { lat, lng, lot: null };
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return given;
  if (!inArea(lat, lng) || !instantLocateLimiter.hit(clientIpFrom(headers())).ok) return given;
  try {
    const house = await findHouse({ lat, lng, address });
    return { lat: house.lat, lng: house.lng, lot: house.lot };
  } catch {
    return given;
  }
}

/** "123 MAIN ST, ROCKY RIVER, OH, 44116" (Census) → "123 Main St, Rocky River, OH 44116"; drops a trailing country. */
function tidyAddress(formatted: string): string {
  let s = formatted.replace(/,\s*(USA|United States(?: of America)?)\s*$/i, "").trim();
  if (s === s.toUpperCase()) {
    s = s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\b([A-Z][a-z]),?\s+(\d{5})\b/, (_m, st: string, zip: string) => `${st.toUpperCase()} ${zip}`);
  }
  return s.replace(/,\s*([A-Z]{2}),\s*(\d{5})/, ", $1 $2").slice(0, 300);
}

// ---------- 2. spot + services → measured, priced ----------

const QuoteInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().min(3).max(300),
  services: z.array(z.string().regex(SLUG_RE)).min(1).max(20),
});

export type InstantFacts = Pick<PropertyMeasurements, "driveway_sqft" | "walkway_sqft" | "lawn_sqft" | "beds_sqft">;
export type InstantQuoteResult =
  | {
      ok: true;
      /** The saved quote, to hand back with the name and phone. Null when it couldn't be saved. */
      id: string | null;
      lines: InstantLine[];
      /** What we measured, for the "here's what we saw" line. Null when measuring wasn't possible. */
      facts: InstantFacts | null;
      /** Local development without an AI key: made-up measurements so the flow can be seen end to end. */
      demo: boolean;
    }
  | { ok: false; error: string };

type Measured = { m: PropertyMeasurements; notes: string | null; lotAcres: number | null; items: PropertyItem[]; reused: boolean };

async function measure(lat: number, lng: number, address: string): Promise<Measured | null> {
  const db = getSupabaseAdmin();
  if (!db || !process.env.ANTHROPIC_API_KEY) return null;

  // The county auditor's record for the lot and the photo, at the same time. Either can be missing.
  const [house, aerial] = await Promise.all([
    findHouse({ lat, lng, address }).catch(() => null),
    fetchAerial(lat, lng),
  ]);
  const auditor = house?.auditor ?? null;
  const lotAcres = auditor?.lot_acres ?? null;
  if (!aerial && !auditor) {
    console.error("[instant-quote] no aerial photo and no auditor record for", lat, lng);
    return null;
  }
  const out = await measureProperty(
    db,
    {
      image: aerial ? { data: aerial.data, mediaType: aerial.mediaType } : null,
      frameFeet: FRAME_FEET,
      address,
      lotAcres,
      hasLotLines: aerial?.hasLotLines ?? false,
      auditor,
    },
    { worker: "instant-quote", signal: AbortSignal.timeout(MEASURE_TIMEOUT_MS) },
  );
  const { notes, items, ...raw } = out;
  // Confidence 0 with nothing measured is the model saying "that's not a house lot".
  if (raw.confidence === 0 && raw.driveway_sqft + raw.lawn_sqft + raw.roof_sqft === 0) return null;
  const m = clampMeasurements(raw, { lotSqft: lotAcres === null ? null : lotAcres * SQFT_PER_ACRE, frameSqft: FRAME_SQFT });
  return { m, notes: notes || null, lotAcres, items, reused: false };
}

/** A typical west-side lot, for local development only (no AI key set). Never used in production. */
const DEMO: Measured = {
  m: { driveway_sqft: 840, walkway_sqft: 180, lawn_sqft: 5200, beds_sqft: 260, roof_sqft: 1650, bush_count: 9, confidence: 0.5 },
  notes: "Demo measurements (no AI key in this environment).",
  lotAcres: null,
  items: [],
  reused: false,
};

export async function getInstantQuote(input: z.input<typeof QuoteInput>): Promise<InstantQuoteResult> {
  const parsed = QuoteInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Pick at least one service to get a price." };
  const { address } = parsed.data;
  const lat = round5(parsed.data.lat);
  const lng = round5(parsed.data.lng);
  if (!inArea(lat, lng)) return { ok: false, error: OUT_OF_AREA };

  const ip = clientIpFrom(headers());
  if (!instantQuoteLimiter.hit(ip).ok) {
    return { ok: false, error: `You've run a few quotes in a row. Give it a few minutes, or ${callUs.charAt(0).toLowerCase()}${callUs.slice(1)}` };
  }

  // Only services that are really on offer, in the site's order.
  const offered = await loadDoorServices();
  const picked = offered.filter((s) => parsed.data.services.includes(s.slug)).map((s) => ({ slug: s.slug, name: s.name }));
  if (picked.length === 0) return { ok: false, error: "Those services aren't available right now. Pick another." };

  const db = getSupabaseAdmin();
  const { rates } = await getWebsiteConfig();

  let measured: Measured | null = null;
  let demo = false;

  // The same spot measured recently: reuse it (same numbers for the visitor, no second AI bill).
  if (db) {
    try {
      const since = new Date(Date.now() - REUSE_DAYS * 86_400_000).toISOString();
      const { data } = await db
        .from("instant_quotes")
        .select("measurements, notes, lot_acres, breakdown")
        .eq("lat", lat)
        .eq("lng", lng)
        .eq("measured_by", "ai")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      // A measurement saved before the itemized list existed is measured again, so the owner gets the breakdown.
      const items = data?.breakdown?.items ?? [];
      if (data?.measurements && items.length > 0) {
        measured = { m: data.measurements as unknown as PropertyMeasurements, notes: data.notes, lotAcres: data.lot_acres, items, reused: true };
      }
    } catch {
      /* table not there yet, or unreachable: measure fresh */
    }
  }

  if (!measured) {
    try {
      measured = await measure(lat, lng, address);
    } catch (e) {
      // Spend cap, model refusal, timeout: the visitor still gets to leave their number.
      console.error("[instant-quote] measuring failed:", e instanceof Error ? e.message : e);
    }
    if (!measured && process.env.NODE_ENV === "development" && !process.env.ANTHROPIC_API_KEY) {
      measured = DEMO;
      demo = true;
    }
  }

  const lines = priceLines(picked, measured?.m ?? null, rates);

  let id: string | null = null;
  if (db && !demo) {
    try {
      const { data, error } = await db
        .from("instant_quotes")
        .insert({
          address,
          lat,
          lng,
          lot_acres: measured?.lotAcres ?? null,
          measurements: measured ? (measured.m as unknown as Record<string, number>) : null,
          measured_by: measured ? "ai" : "none",
          notes: measured?.notes ?? null,
          // The owner's breakdown: every piece measured, and the arithmetic behind each price at today's rates.
          breakdown: {
            model: measured ? PROPERTY_MEASURE_MODEL : null,
            reused: measured?.reused ?? false,
            items: measured?.items ?? [],
            pricing: picked.map((s) => explainLine(s, measured?.m ?? null, rates)),
          },
          services: picked.map((s) => s.slug),
          lines,
          ip: ip === "unknown" ? null : ip.slice(0, 64),
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      id = data.id;
    } catch (e) {
      console.error("[instant-quote] could not save the quote:", e instanceof Error ? e.message : e);
    }
  }

  const facts = measured
    ? {
        driveway_sqft: measured.m.driveway_sqft,
        walkway_sqft: measured.m.walkway_sqft,
        lawn_sqft: measured.m.lawn_sqft,
        beds_sqft: measured.m.beds_sqft,
      }
    : null;
  return { ok: true, id, lines, facts, demo };
}

// ---------- 3. name + phone → lead ----------

const ClaimInput = z.object({
  id: z.string().uuid().nullable(),
  name: z.string().trim().min(2, "Add your name.").max(100),
  phone: z
    .string()
    .trim()
    .refine((v) => normalizePhone(v).length === 10, "Add a 10-digit phone number.")
    .transform((v) => normalizePhone(v)),
  address: z.string().trim().min(3).max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  services: z.array(z.string().regex(SLUG_RE)).min(1).max(20),
  /** Hidden field real people never fill. */
  company: z.string().max(200).optional(),
  /** The page they were on ("/snow", "/"), for the lead's source tags. */
  page: z.string().max(80).optional(),
  /** utm_* tags from the page's address (a flyer or door-hanger QR, an ad), so the lead is credited like the old form's. */
  utm: z
    .object({
      source: z.string().trim().max(200).optional(),
      medium: z.string().trim().max(200).optional(),
      campaign: z.string().trim().max(200).optional(),
      content: z.string().trim().max(200).optional(),
      term: z.string().trim().max(200).optional(),
    })
    .optional(),
});

export type ClaimResult = { ok: true; firstName: string } | { ok: false; error: string; field?: "name" | "phone" };

export async function claimInstantQuote(input: z.input<typeof ClaimInput>): Promise<ClaimResult> {
  const parsed = ClaimInput.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0] === "name" ? "name" : issue?.path[0] === "phone" ? "phone" : undefined;
    return { ok: false, error: field ? issue.message : "Something's missing. Check your name and number.", field };
  }
  const data = parsed.data;
  const firstName = data.name.split(/\s+/)[0];

  // Bots fill the hidden field: pretend it worked, store nothing.
  if ((data.company ?? "").trim() !== "") return { ok: true, firstName };

  const db = getSupabaseAdmin();
  if (!db) {
    console.error("[instant-quote] Supabase is not configured; lead not saved:", JSON.stringify({ ...data, company: undefined }));
    return { ok: false, error: `We couldn't save that just now. ${callUs}` };
  }
  if (!quoteRateLimiter.hit(clientIpFrom(headers())).ok) {
    return { ok: false, error: `That's a lot of requests in a few minutes. ${callUs}` };
  }

  try {
    // What the visitor was actually shown comes from our own row, never from the browser.
    let shown: { lines: InstantLine[]; services: string[]; lot_acres: number | null } | null = null;
    if (data.id) {
      const { data: row } = await db.from("instant_quotes").select("lines, services, lot_acres").eq("id", data.id).maybeSingle();
      if (row) shown = { lines: row.lines as InstantLine[], services: row.services, lot_acres: row.lot_acres };
    }
    const slugs = shown?.services.length ? shown.services : data.services;

    const { data: rows, error: servicesError } = await db.from("services").select("id, slug, name").eq("active", true).in("slug", slugs);
    if (servicesError) throw new Error(`services lookup: ${servicesError.message}`);
    const picked = slugs.map((slug) => (rows ?? []).find((r) => r.slug === slug)).filter((r): r is { id: string; slug: string; name: string } => !!r);

    const customer = await upsertCustomer(db, {
      name: data.name,
      phone: data.phone,
      address: data.address,
      lat: data.lat,
      lng: data.lng,
      lot_acres: shown?.lot_acres ?? null,
      snow_list: slugs.includes("snow-removal"),
    });

    // The prices they saw go on top of the customer's notes (shown on the lead and customer pages),
    // so whoever calls them back quotes the same numbers.
    const today = localDate(new Date());
    const wanted = shown
      ? shown.lines.map((l) => `${l.name} ${formatLinePrice(l)}${l.basis_note ? ` (${l.basis_note})` : ""}`).join("; ")
      : picked.map((s) => s.name).join(", ");
    const note = `Website instant quote ${today}: ${wanted || "no services matched"}.${shown ? " These prices were shown on the site as estimates." : ""}`;
    const notes = customer.notes?.trim() ? `${note}\n${customer.notes.trim()}` : note;
    const { error: notesError } = await db.from("customers").update({ notes }).eq("id", customer.id);
    if (notesError) console.error(`[instant-quote] notes update failed (${customer.id}):`, notesError.message);

    // Where they came from: the tags on the link they followed (flyer, hanger, ad), else just "the website".
    const visitorUtm = Object.fromEntries(Object.entries(data.utm ?? {}).filter(([, v]) => !!v)) as Record<string, string>;
    const utm = visitorUtm.source ? visitorUtm : { source: "instant-quote", medium: "website", content: (data.page ?? "").slice(0, 80) || undefined };
    const leadRow: Partial<Lead> = {
      customer_id: customer.id,
      source: "instant",
      utm,
      requested_service_ids: picked.map((s) => s.id),
      custom_request: null,
      preferred_days: [],
      photo_paths: [],
      status: "new",
      // The flyer worker whose QR code brought them (the link's tags, or the cookie from an earlier scan).
      flyer_worker_id: await flyerWorkerIdFor(db, visitorUtm),
    };
    const { data: lead, error: leadError } = await db.from("leads").insert(leadRow).select("id").single();
    if (leadError || !lead) throw new Error(`lead insert: ${leadError?.message ?? "no row returned"}`);

    // Best effort from here: the lead is saved and the owner sees it.
    try {
      await recordHangerBooking(db, { utm: visitorUtm, cookie: cookies().get(HANGER_COOKIE)?.value ?? null, leadId: lead.id });
    } catch (e) {
      console.error(`[instant-quote] hanger attribution failed for lead ${lead.id}:`, e instanceof Error ? e.message : e);
    }
    if (data.id) {
      const { error } = await db.from("instant_quotes").update({ name: data.name, phone: data.phone, lead_id: lead.id }).eq("id", data.id);
      if (error) console.error(`[instant-quote] could not link quote ${data.id} to lead ${lead.id}:`, error.message);
    }
    try {
      await enqueueTask(db, { type: "quote", payload: { lead_id: lead.id }, dedupeKey: `quote:${lead.id}` });
    } catch (e) {
      console.error(`[instant-quote] enqueue failed for lead ${lead.id}:`, e instanceof Error ? e.message : e);
    }
    console.log(`[instant-quote] saved lead ${lead.id} (quote ${data.id ?? "unsaved"})`);
    return { ok: true, firstName };
  } catch (e) {
    console.error("[instant-quote] claim failed:", e instanceof Error ? e.message : e, JSON.stringify({ name: data.name, phone: data.phone, address: data.address }));
    return { ok: false, error: `That didn't go through. Try again, or ${callUs.charAt(0).toLowerCase()}${callUs.slice(1)}` };
  }
}
