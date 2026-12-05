"use client"

import * as React from "react"
import { saveWebsiteSettings } from "@/app/admin/actions/website"
import { useActionRunner } from "@/components/admin/inbox/use-action"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Switch } from "@/components/ui/switch"
import { BASIS_LABELS, INSTANT_BASES, priceFor, type InstantBasis, type InstantRates } from "@/lib/instant-quote/pricing"

type Row = { enabled: boolean; basis: InstantBasis; rate: string; min: string; per: string }

/** A worked example under each row, so a rate is never just a bare number. */
const EXAMPLE: Record<InstantBasis, { amount: number; text: string }> = {
  driveway_sqft: { amount: 800, text: "an 800 sq ft driveway" },
  paved_sqft: { amount: 900, text: "900 sq ft of driveway and walks" },
  lawn_sqft: { amount: 5000, text: "a 5,000 sq ft lawn" },
  beds_sqft: { amount: 250, text: "250 sq ft of beds" },
  roof_sqft: { amount: 1600, text: "a 1,600 sq ft roof" },
  bush_count: { amount: 8, text: "8 bushes" },
  flat: { amount: 0, text: "" },
}

function example(row: Row): string {
  const rate = Number(row.rate)
  const min = Number(row.min)
  if (!row.enabled) return "Off: shown as “We’ll price it”, and you price it by hand."
  if (!Number.isFinite(rate) || !Number.isFinite(min)) return ""
  const per = row.per.trim() ? ` ${row.per.trim()}` : ""
  if (row.basis === "flat") return `Always $${priceFor(0, min, 0).toLocaleString("en-US")}${per}.`
  const ex = EXAMPLE[row.basis]
  const price = priceFor(rate, min, ex.amount)
  return `${ex.text.charAt(0).toUpperCase()}${ex.text.slice(1)} comes to $${price.toLocaleString("en-US")}${per}.`
}

export function WebsiteForm({
  homePage,
  rates,
  services,
}: {
  homePage: "default" | "snow"
  rates: InstantRates
  services: { slug: string; name: string }[]
}) {
  const { pending, run } = useActionRunner()
  const [home, setHome] = React.useState(homePage)
  const [rows, setRows] = React.useState<Record<string, Row>>(() =>
    Object.fromEntries(
      services.map((s) => {
        const r = rates[s.slug]
        return [
          s.slug,
          r
            ? { enabled: r.enabled, basis: r.basis, rate: String(r.rate), min: String(r.min), per: r.per }
            : { enabled: false, basis: "flat" as InstantBasis, rate: "0", min: "0", per: "" },
        ]
      }),
    ),
  )
  const set = (slug: string, patch: Partial<Row>) => setRows((cur) => ({ ...cur, [slug]: { ...cur[slug], ...patch } }))

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        void run(() =>
          saveWebsiteSettings({
            home_page: home,
            rates: Object.fromEntries(
              Object.entries(rows).map(([slug, r]) => [slug, { enabled: r.enabled, basis: r.basis, rate: Number(r.rate), min: Number(r.min), per: r.per }]),
            ),
          }),
        )
      }}
    >
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Home page</CardTitle>
          <CardDescription>
            What people see at eodlawns.com. The snow page is always at eodlawns.com/snow too, so you can look at it before you switch.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">Home page</legend>
            {(
              [
                { value: "default", title: "Regular home page", body: "The year-round page with the fall cleanup headline." },
                { value: "snow", title: "Snow page", body: "The plow truck, the globe and the instant quote." },
              ] as const
            ).map((o) => (
              <label
                key={o.value}
                className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${home === o.value ? "border-ink bg-secondary" : "border-border"}`}
              >
                <input type="radio" name="home_page" value={o.value} checked={home === o.value} onChange={() => setHome(o.value)} className="mt-1 size-4 accent-ink" />
                <span>
                  <span className="block text-sm font-medium text-ink">{o.title}</span>
                  <span className="block text-sm text-ink-muted">{o.body}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Instant quote prices</CardTitle>
          <CardDescription>
            The website measures the property from a satellite photo, then charges the rate times what it measured, never less than the minimum, rounded to a clean number (the nearest $5, or left alone when it ends in 9). Change any number here and the site uses it
            right away.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {services.map((s) => {
            const r = rows[s.slug]
            const id = `rate-${s.slug}`
            const flat = r.basis === "flat"
            return (
              <div key={s.slug} className="rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold text-ink">{s.name}</p>
                  <label className="flex items-center gap-2 text-sm text-ink-muted">
                    <span>{r.enabled ? "Shows a price" : "No instant price"}</span>
                    <Switch checked={r.enabled} onCheckedChange={(v) => set(s.slug, { enabled: v })} aria-label={`Show an instant price for ${s.name}`} />
                  </label>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-basis`}>Priced by</Label>
                    <NativeSelect id={`${id}-basis`} value={r.basis} onChange={(e) => set(s.slug, { basis: e.target.value as InstantBasis })} disabled={!r.enabled}>
                      {INSTANT_BASES.map((b) => (
                        <option key={b} value={b}>
                          {BASIS_LABELS[b]}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-rate`}>{r.basis === "bush_count" ? "Rate ($ each)" : "Rate ($ per sq ft)"}</Label>
                    <Input
                      id={`${id}-rate`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.001"
                      value={flat ? "" : r.rate}
                      onChange={(e) => set(s.slug, { rate: e.target.value })}
                      disabled={!r.enabled || flat}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-min`}>{flat ? "Price ($)" : "Minimum ($)"}</Label>
                    <Input id={`${id}-min`} type="number" inputMode="decimal" min={0} step="1" value={r.min} onChange={(e) => set(s.slug, { min: e.target.value })} disabled={!r.enabled} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`${id}-per`}>Shown after the price</Label>
                    <Input id={`${id}-per`} placeholder="per push, per mow" maxLength={24} value={r.per} onChange={(e) => set(s.slug, { per: e.target.value })} disabled={!r.enabled} />
                  </div>
                </div>
                <p className="mt-2 text-sm text-ink-muted">{example(r)}</p>
              </div>
            )
          })}
        </CardContent>
      </Card>

      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save website settings"}
      </Button>
    </form>
  )
}
