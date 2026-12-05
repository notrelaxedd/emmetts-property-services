import Link from "next/link"
import { QuoteBreakdown } from "@/components/admin/website/quote-breakdown"
import { WebsiteForm } from "@/components/admin/website/website-form"
import { loadDoorServices } from "@/components/quote/services-data"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageHeader } from "@/components/ui/page-header"
import { requireOwner } from "@/lib/auth/session"
import type { InstantQuoteRow } from "@/lib/db/types"
import { formatLinePrice } from "@/lib/instant-quote/pricing"
import { loadWebsiteConfig } from "@/lib/instant-quote/settings"
import { formatPhone } from "@/lib/ops/phone"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const metadata = { title: "Website" }

type Recent = Pick<InstantQuoteRow, "id" | "created_at" | "address" | "lines" | "name" | "phone" | "lead_id" | "measured_by" | "measurements" | "notes" | "breakdown" | "lot_acres">

/** The latest properties priced on the site. Empty (not an error) until the migration is applied. */
async function loadRecent(): Promise<Recent[]> {
  try {
    const { data, error } = await requireSupabaseAdmin()
      .from("instant_quotes")
      .select("id, created_at, address, lines, name, phone, lead_id, measured_by, measurements, notes, breakdown, lot_acres")
      .order("created_at", { ascending: false })
      .limit(30)
    if (error) throw new Error(error.message)
    return data ?? []
  } catch (e) {
    console.warn("[website] recent instant quotes unavailable:", e instanceof Error ? e.message : e)
    return []
  }
}

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

export default async function WebsitePage() {
  await requireOwner()
  const [config, services, recent] = await Promise.all([loadWebsiteConfig(), loadDoorServices(), loadRecent()])

  return (
    <div className="space-y-4">
      <PageHeader title="Website" description="Which home page is live, and what the instant quote charges." />
      <WebsiteForm homePage={config.homePage} rates={config.rates} services={services.map((s) => ({ slug: s.slug, name: s.name }))} />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Recent instant quotes</CardTitle>
          <CardDescription>
            Every address priced on the site. Open the breakdown to see each piece that was measured and how every price was worked out. No name means they saw a price and left without leaving a number: worth a flyer or a knock.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {recent.length === 0 ? (
            <p className="text-sm text-ink-muted">Nobody has run an instant quote yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {recent.map((q) => (
                <li key={q.id} className="grid gap-1 py-3 text-sm sm:grid-cols-[9rem_1fr_auto] sm:gap-4">
                  <span className="text-ink-muted">{when(q.created_at)}</span>
                  <span>
                    <span className="block font-medium text-ink">{q.address}</span>
                    <span className="block text-ink-muted">
                      {q.lines.map((l) => `${l.name} ${formatLinePrice(l)}`).join(" · ") || "No services"}
                      {q.measured_by === "none" && " (couldn't measure)"}
                    </span>
                  </span>
                  <span className="sm:text-right">
                    {q.name ? (
                      <>
                        <span className="block font-medium text-ink">{q.name}</span>
                        <span className="block text-ink-muted">{formatPhone(q.phone)}</span>
                        {q.lead_id && (
                          <Link href={`/admin/leads/${q.lead_id}`} className="text-brand-green-dark underline-offset-4 hover:underline">
                            Open lead
                          </Link>
                        )}
                      </>
                    ) : (
                      <span className="text-ink-muted">Left without a number</span>
                    )}
                  </span>
                  <details className="sm:col-span-3">
                    <summary className="cursor-pointer text-brand-green-dark underline-offset-4 hover:underline">Itemized breakdown</summary>
                    <div className="mt-3 rounded-md border border-border bg-secondary/40 p-3">
                      <QuoteBreakdown quote={q} />
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
