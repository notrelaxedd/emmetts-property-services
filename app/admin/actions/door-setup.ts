"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireOwner } from "@/lib/auth/session"
import type { DoorHours } from "@/lib/db/types"
import { DOOR_SETTINGS_ID } from "@/lib/door/booking"
import { cleanDoorPrices } from "@/lib/door/pricing"
import { check } from "@/lib/ops/types"
import { parseHHMM } from "@/lib/scheduler/time"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"

export type ActionResult = { ok: true; message?: string } | { ok: false; reason: string }

const idSchema = z.string().regex(/^[0-9a-f-]{36}$/i, "Bad id")
const priceInput = z.union([z.string().max(20), z.number(), z.null()]).optional()
const pricesSchema = z.object({ small: priceInput, medium: priceInput, large: priceInput, xl: priceInput })

function fail(e: unknown): ActionResult {
  return { ok: false, reason: e instanceof Error ? e.message : String(e) }
}

function revalidate() {
  revalidatePath("/admin/door")
  revalidatePath("/door")
}

const serviceSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(2, "Give the service a name.").max(80, "Keep the name under 80 characters."),
  doorEnabled: z.boolean(),
  prices: pricesSchema,
})

/** Save one service's name, door prices and whether reps can sell it. A blank price = "Quote on site". */
export async function saveDoorService(input: z.input<typeof serviceSchema>): Promise<ActionResult> {
  await requireOwner()
  const parsed = serviceSchema.safeParse(input)
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Check the service." }
  const v = parsed.data
  try {
    const rows = check(
      await requireSupabaseAdmin()
        .from("services")
        .update({ name: v.name, door_enabled: v.doorEnabled, door_prices: cleanDoorPrices(v.prices) })
        .eq("id", v.id)
        .select("id"),
      "saveDoorService",
    )
    if (!rows?.length) return { ok: false, reason: "That service no longer exists. Refresh the page." }
    revalidate()
    return { ok: true, message: `${v.name} saved.` }
  } catch (e) {
    return fail(e)
  }
}

const slugify = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)

const newServiceSchema = z.object({
  name: z.string().trim().min(2, "Give the service a name.").max(80, "Keep the name under 80 characters."),
  prices: pricesSchema,
})

/**
 * Add a service reps can sell at the door. It is created as a normal service (so it also shows wherever
 * the full service list does), never auto-quoted, with a one-hour default length.
 */
export async function addDoorService(input: z.input<typeof newServiceSchema>): Promise<ActionResult> {
  await requireOwner()
  const parsed = newServiceSchema.safeParse(input)
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Check the service." }
  const v = parsed.data
  const slug = slugify(v.name)
  if (!slug) return { ok: false, reason: "Use letters or numbers in the name." }
  try {
    const db = requireSupabaseAdmin()
    const clash = check(await db.from("services").select("id").eq("slug", slug).maybeSingle(), "addDoorService(slug)")
    if (clash) return { ok: false, reason: "A service with that name already exists." }
    const last = check(await db.from("services").select("sort_order").order("sort_order", { ascending: false }).limit(1).maybeSingle(), "addDoorService(order)")
    check(
      await db.from("services").insert({
        slug,
        name: v.name,
        active: true,
        auto_quote: false,
        default_crew_size: 1,
        minutes_rule: { base: 60, per_acre: 0, tree_cover: { none: 1, light: 1, medium: 1, heavy: 1 } },
        seasonal: "all",
        sort_order: (last?.sort_order ?? 0) + 10,
        door_enabled: true,
        door_prices: cleanDoorPrices(v.prices),
      }),
      "addDoorService",
    )
    revalidate()
    return { ok: true, message: `${v.name} added. Reps can sell it now.` }
  } catch (e) {
    return fail(e)
  }
}

const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/
const hoursSchema = z.object({
  /** Seven rows, Sunday first. `open: false` = no bookings that day. */
  days: z.array(z.object({ open: z.boolean(), start: z.string(), end: z.string() })).length(7),
  slotStep: z.number().int().min(15, "Start times must be at least 15 minutes apart.").max(240),
  daysAhead: z.number().int().min(1, "Let reps book at least a day ahead.").max(120),
})

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** Save the hours reps may book in, how far apart start times are, and how far ahead they can book. */
export async function saveDoorHours(input: z.input<typeof hoursSchema>): Promise<ActionResult> {
  await requireOwner()
  const parsed = hoursSchema.safeParse(input)
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Check the hours." }
  const v = parsed.data
  const hours: DoorHours = {}
  for (let i = 0; i < 7; i++) {
    const d = v.days[i]
    if (!d.open) continue
    if (!timeRe.test(d.start) || !timeRe.test(d.end)) return { ok: false, reason: `Set both times for ${DAY_NAMES[i]}.` }
    if (parseHHMM(d.end) <= parseHHMM(d.start)) return { ok: false, reason: `${DAY_NAMES[i]}: the end time must be after the start.` }
    hours[String(i)] = { start: d.start, end: d.end }
  }
  try {
    check(
      await requireSupabaseAdmin()
        .from("door_settings")
        .upsert({ id: DOOR_SETTINGS_ID, hours, slot_step: v.slotStep, days_ahead: v.daysAhead }, { onConflict: "id" }),
      "saveDoorHours",
    )
    revalidate()
    return { ok: true, message: "Bookable hours saved." }
  } catch (e) {
    return fail(e)
  }
}
