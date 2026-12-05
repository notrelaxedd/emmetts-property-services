import type { InstantBreakdown, InstantQuoteRow } from "@/lib/db/types"
import { BASIS_LABELS, type InstantBasis } from "@/lib/instant-quote/pricing"

type Part = InstantBreakdown["items"][number]["part"]

/** Display order, heading and the measurement each part adds up to. */
const PARTS: Array<{ part: Part; title: string; total: string; unit: "sq ft" | "" }> = [
  { part: "driveway", title: "Driveway", total: "driveway_sqft", unit: "sq ft" },
  { part: "walkway", title: "Walks", total: "walkway_sqft", unit: "sq ft" },
  { part: "lawn", title: "Lawn", total: "lawn_sqft", unit: "sq ft" },
  { part: "beds", title: "Beds", total: "beds_sqft", unit: "sq ft" },
  { part: "roof", title: "Roof", total: "roof_sqft", unit: "sq ft" },
  { part: "bushes", title: "Bushes", total: "bush_count", unit: "" },
]

const n = (v: number) => Math.round(v).toLocaleString("en-US")
const money = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`
const rateText = (rate: number, basis: string | null) => `$${rate.toLocaleString("en-US", { maximumFractionDigits: 3 })} ${basis === "bush_count" ? "each" : "per sq ft"}`

/** One sentence of arithmetic per price: what was multiplied, and which rule set the final number. */
function mathText(p: InstantBreakdown["pricing"][number]): string {
  const basis = p.basis && p.basis in BASIS_LABELS ? BASIS_LABELS[p.basis as InstantBasis].toLowerCase() : "nothing"
  const unit = p.basis === "bush_count" ? "bushes" : "sq ft"
  switch (p.rule) {
    case "rate":
      return `${n(p.amount ?? 0)} ${unit} × ${rateText(p.rate ?? 0, p.basis)} = ${money(p.raw ?? 0)}${p.raw !== p.price ? `, rounded to ${money(p.price ?? 0)}` : ""}.`
    case "minimum":
      return `${n(p.amount ?? 0)} ${unit} × ${rateText(p.rate ?? 0, p.basis)} = ${money(p.raw ?? 0)}, under the ${money(p.min ?? 0)} minimum, so the minimum was charged.`
    case "flat":
      return "Flat price, not based on a measurement."
    case "off":
      return "Instant price is switched off for this service."
    case "no_rate":
      return "No rate set for this service."
    case "not_measured":
      return "The property could not be measured."
    case "nothing_there":
      return `Priced by ${basis}, and none was found on the property.`
  }
}

/**
 * The owner's view of one instant quote: every piece the model measured and how, then the arithmetic
 * behind each price. Rows saved before the breakdown existed only have totals.
 */
export function QuoteBreakdown({ quote }: { quote: Pick<InstantQuoteRow, "measurements" | "notes" | "breakdown" | "lot_acres" | "measured_by"> }) {
  const m = quote.measurements
  const b = quote.breakdown
  if (quote.measured_by === "none" || !m) {
    return <p className="text-sm text-ink-muted">The property could not be measured, so no prices were shown.</p>
  }
  const items = b?.items ?? []
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="font-semibold text-ink">What was measured</p>
        <p className="text-ink-muted">
          {[
            b?.model ? `Measured by ${b.model}${b.reused ? " (reused from an earlier quote of this address)" : ""}` : null,
            typeof m.confidence === "number" ? `confidence ${Math.round(m.confidence * 100)}%` : null,
            quote.lot_acres ? `lot ${n(quote.lot_acres * 43_560)} sq ft on county record` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <table className="mt-2 w-full border-collapse">
          <tbody>
            {PARTS.map(({ part, title, total, unit }) => {
              const rows = items.filter((i) => i.part === part)
              const used = m[total] ?? 0
              const sum = rows.reduce((s, i) => s + i.amount, 0)
              if (rows.length === 0 && used === 0) return null
              return (
                <tr key={part} className="border-t border-border align-top">
                  <th scope="row" className="w-24 py-2 pr-3 text-left font-medium text-ink">
                    {title}
                  </th>
                  <td className="py-2">
                    {rows.length === 0 ? (
                      <span className="text-ink-muted">No itemized pieces saved.</span>
                    ) : (
                      <ul className="space-y-1">
                        {rows.map((i, idx) => (
                          <li key={idx} className="flex flex-wrap justify-between gap-x-4">
                            <span>
                              <span className="text-ink">{i.label}</span>
                              {i.how && <span className="text-ink-muted"> ({i.how})</span>}
                            </span>
                            <span className="tabular-nums text-ink">
                              {n(i.amount)} {unit}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-1 flex justify-between gap-4 font-medium text-ink">
                      <span>Total used for pricing</span>
                      <span className="tabular-nums">
                        {n(used)} {unit}
                      </span>
                    </p>
                    {rows.length > 0 && Math.abs(sum - used) > Math.max(10, used * 0.02) && (
                      <p className="text-ink-muted">
                        The pieces add up to {n(sum)} {unit}; the total differs because the model rounded or it was capped to the lot size.
                      </p>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {quote.notes && <p className="mt-2 text-ink-muted">Model&apos;s note: {quote.notes}</p>}
      </div>

      {b && b.pricing.length > 0 && (
        <div>
          <p className="font-semibold text-ink">How each price was worked out</p>
          <ul className="mt-1 divide-y divide-border">
            {b.pricing.map((p) => (
              <li key={p.slug} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span>
                  <span className="block font-medium text-ink">{p.name}</span>
                  <span className="block text-ink-muted">{mathText(p)}</span>
                </span>
                <span className="font-medium tabular-nums text-ink">{p.price === null ? "Not priced" : `${money(p.price)}${p.per ? ` ${p.per}` : ""}`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!b && <p className="text-ink-muted">This quote was saved before itemized breakdowns were added, so only the totals are on file.</p>}
    </div>
  )
}
