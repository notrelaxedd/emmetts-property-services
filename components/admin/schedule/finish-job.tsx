"use client"

import * as React from "react"
import { CheckCircle2 } from "lucide-react"
import type { FinishPay } from "@/app/admin/actions/schedule"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import type { ScheduleJob } from "./types"

type How = FinishPay["how"]
const CHOICES: { how: How; label: string }[] = [
  { how: "cash", label: "Cash" },
  { how: "check", label: "Check" },
  { how: "card", label: "Card link" },
  { how: "later", label: "Not yet" },
]
const money = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)

/**
 * "Job finished?" on the job sheet, for a job that's on (booked / in progress): hours on site, then one
 * question, "How did they pay?" (cash, check, card link or not yet), and one button that marks it done
 * and takes the payment (`finishAndCollect`). Mount it with `key={job.id}` so it resets per job.
 */
export function FinishJob({
  job,
  pending,
  onFinish,
}: {
  job: ScheduleJob
  pending: boolean
  onFinish: (hours: number, pay: FinishPay) => void
}) {
  const price = job.quote?.priceTotal ?? 0
  const owes = !!job.quote && !job.quote.paidAt && price > 0
  const said = job.quote?.paymentMethod ?? null
  const [hours, setHours] = React.useState(() => String(Math.max(0.25, Math.round((job.hours > 0 ? job.hours : job.estMinutes / 60) * 4) / 4)))
  const [how, setHow] = React.useState<How>(() => (said === "cash" || said === "check" ? said : said === "stripe" && job.email ? "card" : "later"))
  const [amount, setAmount] = React.useState(() => String(price))
  const [checkNumber, setCheckNumber] = React.useState("")
  const ids = { hours: `fin-hours-${job.id}`, amount: `fin-amount-${job.id}`, check: `fin-check-${job.id}` }

  const h = Number(hours)
  const amt = Number(amount)
  const inPerson = how === "cash" || how === "check"
  const ready = h >= 0.25 && h <= 24 && (!owes || !inPerson || amt > 0)
  const buttonLabel = !owes
    ? "Mark done"
    : inPerson
      ? `Done · paid ${amt > 0 ? money(amt) : ""} ${how}`
      : how === "card"
        ? "Done · email card link"
        : "Done · collect later"

  return (
    <form
      className="space-y-3 rounded-md border-2 border-brand-green-dark/60 bg-brand-green/10 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        const pay: FinishPay = !owes
          ? { how: "later" }
          : how === "cash"
            ? { how, amount: amt }
            : how === "check"
              ? { how, amount: amt, checkNumber: checkNumber.trim() || null }
              : { how }
        onFinish(h, pay)
      }}
    >
      <p className="text-sm font-semibold text-ink">Job finished?</p>
      <div className="grid gap-1.5">
        <Label htmlFor={ids.hours}>Hours on site</Label>
        <Input id={ids.hours} type="number" inputMode="decimal" min={0.25} max={24} step={0.25} className="h-11 w-28" value={hours} disabled={pending} onChange={(e) => setHours(e.target.value)} />
      </div>

      {owes ? (
        <>
          <div className="grid gap-1.5">
            <p className="text-sm font-medium text-ink" id={`fin-how-${job.id}`}>
              How did they pay the {money(price)}?
            </p>
            <div role="radiogroup" aria-labelledby={`fin-how-${job.id}`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHOICES.map((c) => {
                const off = pending || (c.how === "card" && !job.email)
                return (
                  <button
                    key={c.how}
                    type="button"
                    role="radio"
                    aria-checked={how === c.how}
                    disabled={off}
                    onClick={() => setHow(c.how)}
                    className={cn(
                      "h-11 rounded-md border px-2 text-sm font-medium text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                      how === c.how ? "border-brand-green-dark bg-brand-green/30" : "border-ink/15 bg-white hover:bg-ink/[0.04]",
                    )}
                  >
                    {c.label}
                  </button>
                )
              })}
            </div>
          </div>

          {inPerson ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor={ids.amount}>Amount received ($)</Label>
                <Input id={ids.amount} type="number" inputMode="decimal" min={0} step={1} className="h-11" value={amount} disabled={pending} onChange={(e) => setAmount(e.target.value)} />
              </div>
              {how === "check" ? (
                <div className="grid gap-1.5">
                  <Label htmlFor={ids.check}>Check number (optional)</Label>
                  <Input id={ids.check} maxLength={40} className="h-11" value={checkNumber} disabled={pending} onChange={(e) => setCheckNumber(e.target.value)} />
                </div>
              ) : null}
            </div>
          ) : null}

          <p className="text-xs text-ink-muted">
            {inPerson
              ? amt - price >= 0.01
                ? `The extra ${money(amt - price)} is a tip and counts as money made.`
                : amt > 0 && price - amt >= 0.01
                  ? `The quote is ${money(price)}. The difference is noted on the quote.`
                  : "Marks the job paid. No card fee."
              : how === "card"
                ? `Emails ${job.email ?? "the customer"} a link to pay by card. It stays under Owed to you until they pay.`
                : `It stays under Owed to you on the Money page until you collect.${job.email ? "" : " No email on file, so a card link can't be sent."}`}
          </p>
        </>
      ) : null}

      <Button type="submit" disabled={pending || !ready} className="h-11">
        <CheckCircle2 aria-hidden="true" /> {pending ? "Saving…" : buttonLabel}
      </Button>
    </form>
  )
}
