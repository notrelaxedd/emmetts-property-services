"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { EXPENSE_CATEGORIES } from "@/app/admin/money/math"
import { actorOf } from "@/components/admin/inbox/server"
import { requireOwner } from "@/lib/auth/session"
import { loadSiteRecords } from "@/lib/bank/load"
import { autoMatch } from "@/lib/bank/match"
import { fingerprints, parseBankCsv } from "@/lib/bank/parse"
import type { BankTransaction } from "@/lib/db/types"
import { check, type Db } from "@/lib/ops/types"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"
import { recordCashOrCheckPayment } from "./quotes"

export type ActionResult = { ok: true; message?: string } | { ok: false; reason: string }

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
 * "Import statement" on /admin/books: reads the bank's CSV, saves the lines it hasn't seen before
 * (re-importing a statement adds nothing) and checks off the sure matches.
 */
export async function importBankCsv(input: z.input<typeof ImportSchema>): Promise<ActionResult> {
  const session = await requireOwner()
  const parsed = ImportSchema.safeParse(input)
  if (!parsed.success) return { ok: false, reason: parsed.error.issues[0]?.message ?? "Couldn't read that file." }
  const read = parseBankCsv(parsed.data.text, { flip: parsed.data.flip })
  if (!read.ok) return { ok: false, reason: read.reason }
  try {
    const db = requireSupabaseAdmin()
    const batch = check(
      await db.from("bank_imports").insert({ filename: parsed.data.filename, row_count: read.lines.length, imported_by: actorOf(session) }).select("id").single(),
      "save import",
    )
    if (!batch) throw new Error("Couldn't save the import.")
    const keys = fingerprints(read.lines)
    const rows = read.lines.map((l, i) => ({ import_id: batch.id, date: l.date, description: l.description, amount: l.amount, fingerprint: keys[i] }))
    let added = 0
    for (const part of chunks(rows, 400)) {
      const saved = check(await db.from("bank_transactions").upsert(part, { onConflict: "fingerprint", ignoreDuplicates: true }).select("id"), "save bank lines") ?? []
      added += saved.length
    }
    check(await db.from("bank_imports").update({ new_count: added }).eq("id", batch.id), "save import count")
    const matched = await runAutoMatch(db)
    revalidate()
    const seen = read.lines.length - added
    return {
      ok: true,
      message:
        `${added} new line${added === 1 ? "" : "s"}` +
        (seen ? `, ${seen} already imported` : "") +
        `. ${matched} checked off automatically.` +
        (read.skipped ? ` ${read.skipped} row${read.skipped === 1 ? "" : "s"} without a date or amount skipped.` : ""),
    }
  } catch (e) {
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
