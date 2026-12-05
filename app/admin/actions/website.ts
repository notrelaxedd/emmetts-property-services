"use server"

import { revalidatePath, revalidateTag } from "next/cache"
import { z } from "zod"
import { errorMessage } from "@/components/admin/inbox/server"
import type { ActionResult } from "@/components/admin/inbox/types"
import { requireOwner } from "@/lib/auth/session"
import { WEBSITE_SETTINGS_ID } from "@/lib/db/types"
import { INSTANT_BASES } from "@/lib/instant-quote/pricing"
import { WEBSITE_CONFIG_TAG } from "@/lib/instant-quote/settings"
import { check } from "@/lib/ops/types"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"

const Rate = z.object({
  enabled: z.boolean(),
  basis: z.enum(INSTANT_BASES),
  rate: z.coerce.number().min(0, "Rates can't be negative.").max(10_000),
  min: z.coerce.number().min(0, "Minimums can't be negative.").max(100_000),
  per: z.string().trim().max(24),
})

const Schema = z.object({
  home_page: z.enum(["default", "snow"]),
  rates: z.record(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/), Rate),
})

export type WebsiteSettingsInput = z.input<typeof Schema>

/** Which home page is live, and what the instant quote charges. Public pages pick it up right away. */
export async function saveWebsiteSettings(input: WebsiteSettingsInput): Promise<ActionResult> {
  await requireOwner()
  try {
    const parsed = Schema.safeParse(input)
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the numbers." }
    check(
      await requireSupabaseAdmin()
        .from("website_settings")
        .upsert({ id: WEBSITE_SETTINGS_ID, home_page: parsed.data.home_page, instant_rates: parsed.data.rates }),
      "website(settings)",
    )
    revalidateTag(WEBSITE_CONFIG_TAG)
    revalidatePath("/")
    revalidatePath("/snow")
    revalidatePath("/admin/website")
    return { ok: true, message: "Website settings saved" }
  } catch (e) {
    return { ok: false, error: errorMessage(e) }
  }
}
