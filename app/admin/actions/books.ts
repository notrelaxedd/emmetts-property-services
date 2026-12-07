"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { EXPENSE_CATEGORIES } from "@/app/admin/money/math"
import { AiCapExceededError, AiConfigError, AiOutputError, AiRefusalError, MAX_STATEMENT_PDF_BYTES, readBankStatement } from "@/lib/ai/claude"
import { actorOf } from "@/components/admin/inbox/server"
import { requireOwner } from "@/lib/auth/session"
import { loadSiteRecords } from "@/lib/bank/load"
import { autoMatch } from "@/lib/bank/match"
import { fingerprints, parseBankCsv, type ParsedLine } from "@/lib/bank/parse"
import { looksLikePdf, statementFingerprints, statementLines } from "@/lib/bank/pdf"
import type { BankTransaction } from "@/lib/db/types"
import { check, type Db } from "@/lib/ops/types"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"
import { recordCashOrCheckPayment } from "./quotes"

export type ActionResult = { ok: true; message?: string; warning?: string } | { ok: false; reason: string }

const Id = z.string().uuid()
const fail = (e: unknown): ActionResult => ({ ok: false, reason: e instanceof Error ? e.message : String(e) })

function revalidate() {
  revalidatePath("/admin/books")
  revalidatePath("/admin/money")
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/**
 * Checks every bank line still marked `new` against the site's payments and expenses and marks the
 * sure ones matched (lib/bank/match.ts). Returns how many lines it checked off.
 */
async function runAutoMatch(db: Db): Promise<number> {
  const lines = check(await db.from("bank_transactions").select("id,date,amount").eq("status", "new").order("date", { ascending: true }).limit(1000), "new bank lines") ?? []
  if (!lines.length) return 0
  const records = await loadSiteRecords(db, lines[0].date, lines[lines.length - 1].date)
  const matches = autoMatch(
    lines.map((l) => ({ id: l.id, date: l.date, amount: Number(l.amount) })),
    records,
  )
  if (!matches.length) return 0
  const rows = matches.flatMap((m) => m.refs.map((r) => ({ transaction_id: m.lineId, kind: r.kind, ref_id: r.id, amount: r.amount })))
  for (const part of chunks(rows, 400)) check(await db.from("bank_matches").insert(part), "save matches")
  const now = new Date().toISOString()
  for (const part of chunks(matches.map((m) => m.lineId), 150)) {
    check(await db.from("bank_transactions").update({ status: "matched", matched_by: "auto", matched_at: now }).in("id", part), "mark matched")
  }
  return matches.length
}

const ImportSchema = z.object({
  filename: z.string().max(200),
  text: z.string().min(1, "That file is empty.").max(4_000_000, "That file is too big. Download a shorter date range."),
  flip: z.boolean(),
})

/**
 * Saves one statement's lines: the ones not seen before (by fingerprint), then checks off the sure
 * matches. Returns the sentence the owner sees.
 */
async function saveStatement(db: Db, by: string, filename: string, lines: ParsedLine[], keys: string[], skipped: number): Promise<string> {
  const batch = check(await db.from("bank_imports").insert({ filename, row_count: lines.length, imported_by: by }).select("id").single(), "save import")
  if (!batch) throw new Error("Couldn't save the import.")
  const rows = lines.map((l, i) => ({ import_id: batch.id, date: l.date, description: l.description, amount: l.amount, fingerprint: keys[i] }))
  let added = 0
  for (const part of chunks(rows, 400)) {
    const saved = check(await db.from("bank_transactions").upsert(part, { onConflict: "fingerprint", ignoreDuplicates: true }).select("id"), "save bank lines") ?? []
    added += saved.length
  }
  check(await db.from("bank_imports").update({ new_count: added }).eq("id", batch.id), "save import count")
  const matched = await runAutoMatch(db)
  revalidate()
  const seen = lines.length - added
  return (
    `${added} new line${added === 1 ? "" : "s"}` +
    (seen ? `, ${seen} already imported` : "") +
    `. ${matched} checked off automatically.` +
    (skipped ? ` ${skipped} row${skipped === 1 ? "" : "s"} without a date or amount skipped.` : "")
  )
}

/**
 * "Import statement" on /admin/books, for a CSV: reads the bank's file, saves the lines it hasn't seen
 * before (re-importing a statement adds nothing) and checks off the sure matches.
 */
export async function importBankCsv(input: z.input<typeof ImportSchema>): Promise<ActionResult> {
  const session = await requireOwner()
  const parsed = ImportSchema.safeParse(input)
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Couldn't read that file." }
  const read = parseBankCsv(parsed.data.text, { flip: parsed.data.flip })
  if (!read.ok) return { ok: false, reason: read.reason }
  try {
    const message = await saveStatement(requireSupabaseAdmin(), actorOf(session), parsed.data.filename, read.lines, fingerprints(read.lines), read.skipped)
    return { ok: true, message }
  } catch (e) {
    return fail(e)
  }
}

const money = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * "Import statement" for a PDF (the form posts the file itself as `file`). Claude reads the lines off
 * the statement (lib/ai/claude.ts), they are checked against the statement's beginning and ending
 * balance, and from there it is the same as a CSV. A statement whose lines don't add up to its balances
 * is still imported, with a warning saying by how much.
 */
export async function importBankPdf(form: FormData): Promise<ActionResult> {
  const session = await requireOwner()
  const file = form.get("file")
  if (!(file instanceof File) || file.size === 0) return { ok: false, reason: "That file is empty." }
  if (file.size > MAX_STATEMENT_PDF_BYTES) return { ok: false, reason: "That PDF is too big (4 MB at most). Download a shorter date range." }
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!looksLikePdf(bytes)) return { ok: false, reason: "That file isn't a PDF." }
  try {
    const db = requireSupabaseAdmin()
    const read = statementLines(await readBankStatement(db, bytes))
    if (!read.ok) return { ok: false, reason: read.reason }
    const message = await saveStatement(db, actorOf(session), file.name.slice(0, 200), read.lines, statementFingerprints(read.lines, read.last4), read.skipped)
    if (read.balance.status === "agrees") return { ok: true, message: `${message} The lines add up to the statement's ending balance.` }
    if (read.balance.status === "unknown") return { ok: true, message }
    const { difference } = read.balance
    return {
      ok: true,
      message,
      warning:
        `The lines read from this PDF come to ${money(difference)} ${difference > 0 ? "more" : "less"} than the statement's ending balance, ` +
        "so a line may be missing, doubled or have the wrong sign. Compare the lines under Needs a look with the statement, or remove it under Imported statements and import it again.",
    }
  } catch (e) {
    if (e instanceof AiCapExceededError) return { ok: false, reason: "Reading a PDF uses the AI budget, and this month's is used up. Raise the cap in Settings and try again." }
    if (e instanceof AiConfigError) return { ok: false, reason: "Reading a PDF needs the AI key (ANTHROPIC_API_KEY), which isn't set." }
    if (e instanceof AiOutputError || e instanceof AiRefusalError) return { ok: false, reason: "Couldn't read that PDF. If it has a lot of pages, try one month at a time." }
    return fail(e)
  }
}

/** "Check again": re-runs the matching, for after you've logged payments or expenses the bank already had. */
export async function recheckBankLines(): Promise<ActionResult> {
  await requireOwner()
  try {
    const matched = await runAutoMatch(requireSupabaseAdmin())
    revalidate()
    return { ok: true, message: matched ? `${matched} more checked off.` : "Nothing new matched." }
  } catch (e) {
    return fail(e)
  }
}

async function newLine(db: Db, lineId: string): Promise<BankTransaction> {
  const line = check(await db.from("bank_transactions").select("*").eq("id", Id.parse(lineId)).maybeSingle(), "bank line")
  if (!line) throw new Error("That bank line is gone.")
  if (line.status !== "new") throw new Error("That line is already checked.")
  return { ...line, amount: Number(line.amount) }
}

async function saveMatch(db: Db, line: BankTransaction, kind: "payment" | "expense", refId: string, by: string) {
  const saved = await db.from("bank_matches").insert({ transaction_id: line.id, kind, ref_id: refId, amount: Math.abs(line.amount) })
  if (saved.error) throw new Error(/duplicate|unique/i.test(saved.error.message) ? "That record is already checked against another bank line." : saved.error.message)
  check(await db.from("bank_transactions").update({ status: "matched", matched_by: by, matched_at: new Date().toISOString() }).eq("id", line.id), "mark matched")
}

/** Money out the site had no record of: adds it as an expense on the bank's date and checks the line off. */
export async function addExpenseFromLine(lineId: string, category: string): Promise<ActionResult> {
  const session = await requireOwner()
  const cat = z.enum(EXPENSE_CATEGORIES).safeParse(category)
  if (!cat.success) return { ok: false, reason: "Pick a category." }
  try {
    const db = requireSupabaseAdmin()
    const line = await newLine(db, lineId)
    if (line.amount >= 0) return { ok: false, reason: "That line is money in, not an expense." }
    const expense = check(
      await db.from("expenses").insert({ date: line.date, category: cat.data, amount: Math.abs(line.amount), note: line.description.slice(0, 300) || null }).select("id").single(),
      "add expense",
    )
    if (!expense) throw new Error("Couldn't add the expense.")
    await saveMatch(db, line, "expense", expense.id, actorOf(session))
    revalidate()
    return { ok: true, message: "Added as an expense." }
  } catch (e) {
    return fail(e)
  }
}

/** A deposit for the same amount as a job nobody has marked paid: records the payment and checks the line off. */
export async function markPaidFromLine(lineId: string, quoteId: string): Promise<ActionResult> {
  const session = await requireOwner()
  try {
    const db = requireSupabaseAdmin()
    const line = await newLine(db, lineId)
    if (line.amount <= 0) return { ok: false, reason: "That line is money out, not a payment." }
    const paid = await recordCashOrCheckPayment(Id.parse(quoteId), { method: "check", amount: line.amount, check_number: null })
    if (!paid.ok) return { ok: false, reason: paid.error }
    await saveMatch(db, line, "payment", quoteId, actorOf(session))
    revalidate()
    return { ok: true, message: "Marked paid and checked off." }
  } catch (e) {
    return fail(e)
  }
}

const AsideSchema = z.enum(["crew_pay", "personal", "transfer", "other"])

/** Not something to match: crew pay (already counted per job), personal, a transfer, or other. */
export async function setLineAside(lineId: string, as: string): Promise<ActionResult> {
  const session = await requireOwner()
  const parsed = AsideSchema.safeParse(as)
  if (!parsed.success) return { ok: false, reason: "Pick what it was." }
  try {
    const db = requireSupabaseAdmin()
    const line = await newLine(db, lineId)
    check(
      await db.from("bank_transactions").update({ status: "set_aside", set_aside_as: parsed.data, matched_by: actorOf(session), matched_at: new Date().toISOString() }).eq("id", line.id),
      "set aside",
    )
    revalidate()
    return { ok: true, message: "Set aside." }
  } catch (e) {
    return fail(e)
  }
}

/** Puts a checked line back under "Needs a look". An expense that was added from it stays on the Money page. */
export async function undoBankLine(lineId: string): Promise<ActionResult> {
  await requireOwner()
  try {
    const db = requireSupabaseAdmin()
    const id = Id.parse(lineId)
    check(await db.from("bank_matches").delete().eq("transaction_id", id), "clear match")
    check(await db.from("bank_transactions").update({ status: "new", set_aside_as: null, matched_by: null, matched_at: null }).eq("id", id), "reopen line")
    revalidate()
    return { ok: true, message: "Back under Needs a look." }
  } catch (e) {
    return fail(e)
  }
}

/** Removes one imported statement and its lines (wrong file, say). Expenses added from it stay. */
export async function deleteBankImport(importId: string): Promise<ActionResult> {
  await requireOwner()
  try {
    const db = requireSupabaseAdmin()
    check(await db.from("bank_imports").delete().eq("id", Id.parse(importId)), "delete import")
    revalidate()
    return { ok: true, message: "Statement removed." }
  } catch (e) {
    return fail(e)
  }
}
