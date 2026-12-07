"use client"

import * as React from "react"
import { RefreshCw, RotateCcw, Trash2, Upload } from "lucide-react"
import {
  addExpenseFromLine,
  deleteBankImport,
  importBankCsv,
  importBankPdf,
  markPaidFromLine,
  recheckBankLines,
  setLineAside,
  undoBankLine,
  type ActionResult,
} from "@/app/admin/actions/books"
import { EXPENSE_CATEGORIES } from "@/app/admin/money/math"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { useToast } from "@/components/ui/toast"

const MAX_BYTES = 3_500_000
/** A PDF goes up whole (lib/ai/claude.ts MAX_STATEMENT_PDF_BYTES; Vercel caps a request at ~4.5 MB). */
const MAX_PDF_BYTES = 4 * 1024 * 1024

const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name)

/** Runs a Books action and toasts what happened. */
function useRun() {
  const { toast } = useToast()
  const [pending, startTransition] = React.useTransition()
  const run = (fn: () => Promise<ActionResult>, failTitle: string, after?: () => void) =>
    startTransition(async () => {
      const r = await fn()
      if (r.ok) {
        toast({ title: r.message ?? "Done", variant: "success", duration: 9000 })
        // Stays up until dismissed: it is the only place the owner hears the statement didn't add up.
        if (r.warning) toast({ title: "Check this statement", description: r.warning, variant: "destructive", duration: 0 })
        after?.()
      } else toast({ title: failTitle, description: r.reason, variant: "destructive", duration: 9000 })
    })
  return { pending, run }
}

/**
 * Pick the bank's statement and import it. A CSV is read in the browser and sent as text; a PDF is sent
 * whole and read on the server.
 */
export function ImportForm() {
  const { toast } = useToast()
  const { pending, run } = useRun()
  const [file, setFile] = React.useState<File | null>(null)
  const [flip, setFlip] = React.useState(false)
  const input = React.useRef<HTMLInputElement>(null)
  const pdf = file ? isPdf(file) : false

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file) return
    if (file.size > (pdf ? MAX_PDF_BYTES : MAX_BYTES)) {
      toast({ title: "That file is too big", description: "Download a shorter date range and try again.", variant: "destructive" })
      return
    }
    const done = () => {
      setFile(null)
      if (input.current) input.current.value = ""
    }
    if (pdf) {
      const form = new FormData()
      form.set("file", file)
      run(() => importBankPdf(form), "Couldn't import that file", done)
      return
    }
    const text = await file.text()
    run(() => importBankCsv({ filename: file.name.slice(0, 200), text, flip }), "Couldn't import that file", done)
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-1.5">
        <Label htmlFor="bank-file">Statement file (PDF or CSV)</Label>
        <input
          ref={input}
          id="bank-file"
          type="file"
          accept=".pdf,application/pdf,.csv,text/csv"
          disabled={pending}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="block w-full rounded-md border border-ink/15 bg-white text-sm text-ink file:mr-3 file:h-11 file:cursor-pointer file:border-0 file:bg-ink/[0.06] file:px-4 file:font-medium file:text-ink"
        />
      </div>
      {pdf ? (
        <p className="text-sm text-ink-muted">Reading a PDF takes a minute or two. Keep this page open until it finishes.</p>
      ) : (
        <div className="flex items-center gap-2">
          <Checkbox id="bank-flip" checked={flip} disabled={pending} onCheckedChange={(v) => setFlip(v === true)} />
          <Label htmlFor="bank-flip" className="font-normal">
            This is a credit card CSV (spending shows as positive numbers)
          </Label>
        </div>
      )}
      <Button type="submit" disabled={pending || !file} className="h-11">
        <Upload aria-hidden="true" /> {pending ? (pdf ? "Reading the PDF…" : "Importing…") : "Import statement"}
      </Button>
    </form>
  )
}

export function RecheckButton() {
  const { pending, run } = useRun()
  return (
    <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => run(() => recheckBankLines(), "Couldn't check again")}>
      <RefreshCw aria-hidden="true" /> {pending ? "Checking…" : "Check again"}
    </Button>
  )
}

const ASIDE: { value: string; label: string }[] = [
  { value: "crew_pay", label: "Crew pay" },
  { value: "personal", label: "Personal / owner" },
  { value: "transfer", label: "Transfer" },
  { value: "other", label: "Other" },
]

function AsideSelect({ lineId, pending, run }: { lineId: string; pending: boolean; run: ReturnType<typeof useRun>["run"] }) {
  return (
    <NativeSelect
      aria-label="Not this: mark it as something else"
      className="h-11 w-40 sm:h-9"
      value=""
      disabled={pending}
      onChange={(e) => {
        const as = e.target.value
        if (as) run(() => setLineAside(lineId, as), "Couldn't set it aside")
      }}
    >
      <option value="">It was…</option>
      {ASIDE.map((a) => (
        <option key={a.value} value={a.value}>
          {a.label}
        </option>
      ))}
    </NativeSelect>
  )
}

/** Money out with no expense on the site: add it (category guessed from the description) or set it aside. */
export function MoneyOutActions({ lineId, guess }: { lineId: string; guess: string }) {
  const { pending, run } = useRun()
  const [category, setCategory] = React.useState(guess)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect aria-label="Expense category" className="h-11 w-36 sm:h-9" value={category} disabled={pending} onChange={(e) => setCategory(e.target.value)}>
        {EXPENSE_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {c[0].toUpperCase() + c.slice(1)}
          </option>
        ))}
      </NativeSelect>
      <Button type="button" size="sm" className="h-11 sm:h-9" disabled={pending} onClick={() => run(() => addExpenseFromLine(lineId, category), "Couldn't add the expense")}>
        {pending ? "Saving…" : "Add expense"}
      </Button>
      <AsideSelect lineId={lineId} pending={pending} run={run} />
    </div>
  )
}

/** Money in with no payment on the site: mark an unpaid job for that amount paid, or set it aside. */
export function MoneyInActions({ lineId, owed }: { lineId: string; owed: { id: string; name: string }[] }) {
  const { pending, run } = useRun()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {owed.map((q) => (
        <Button key={q.id} type="button" size="sm" className="h-11 sm:h-9" disabled={pending} onClick={() => run(() => markPaidFromLine(lineId, q.id), "Couldn't mark it paid")}>
          Mark {q.name} paid
        </Button>
      ))}
      <AsideSelect lineId={lineId} pending={pending} run={run} />
    </div>
  )
}

export function UndoLineButton({ lineId }: { lineId: string }) {
  const { pending, run } = useRun()
  return (
    <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => run(() => undoBankLine(lineId), "Couldn't undo")}>
      <RotateCcw aria-hidden="true" /> Undo
    </Button>
  )
}

export function DeleteImportButton({ importId, label }: { importId: string; label: string }) {
  const { pending, run } = useRun()
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-destructive"
      disabled={pending}
      onClick={() => {
        if (window.confirm(`Remove ${label} and its bank lines? Expenses you added from it stay.`)) run(() => deleteBankImport(importId), "Couldn't remove it")
      }}
    >
      <Trash2 aria-hidden="true" /> Remove
    </Button>
  )
}
