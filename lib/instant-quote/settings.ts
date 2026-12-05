import "server-only";

import { unstable_cache } from "next/cache";
import { WEBSITE_SETTINGS_ID } from "@/lib/db/types";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { mergeRates, type InstantRates } from "./pricing";

export type WebsiteConfig = { homePage: "default" | "snow"; rates: InstantRates };

export const WEBSITE_CONFIG_TAG = "website-config";

const DEFAULTS = (): WebsiteConfig => ({ homePage: "default", rates: mergeRates(null) });

/**
 * The website settings row, straight from the database. Never throws: with no database, or before the
 * instant-quote migration is applied, the site runs on the regular home page and the default rates.
 */
export async function loadWebsiteConfig(): Promise<WebsiteConfig> {
  const db = getSupabaseAdmin();
  if (!db) return DEFAULTS();
  try {
    const { data, error } = await db.from("website_settings").select("home_page, instant_rates").eq("id", WEBSITE_SETTINGS_ID).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return DEFAULTS();
    return { homePage: data.home_page === "snow" ? "snow" : "default", rates: mergeRates(data.instant_rates) };
  } catch (e) {
    console.warn("[website] settings unavailable, using defaults:", e instanceof Error ? e.message : e);
    return DEFAULTS();
  }
}

/** Cached for a minute (and dropped the moment the owner saves on /admin/website), so public pages stay fast. */
export const getWebsiteConfig = unstable_cache(loadWebsiteConfig, [WEBSITE_CONFIG_TAG], {
  revalidate: 60,
  tags: [WEBSITE_CONFIG_TAG],
});
