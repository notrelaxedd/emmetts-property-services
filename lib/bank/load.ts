/** Database reads for the Books page and its import action. Server-side only (takes the admin client). */
import { check, type Db } from "@/lib/ops/types";
import { PAYMENT_METHOD_LABEL } from "@/lib/ops/payment-methods";
import { addDays, localDate } from "@/lib/scheduler/time";
import type { PaymentMethod } from "@/lib/db/types";
import type { Candidate } from "./match";

/** A record the bank might show, plus how it was paid (cash never reaches the bank on its own). */
export type SiteRecord = Candidate & { method: PaymentMethod | null };

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Which of these records already have a bank line checked against them ("kind:id"). */
async function alreadyMatched(db: Db, ids: string[]): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const part of chunks(ids, 150)) {
    const rows = check(await db.from("bank_matches").select("kind,ref_id").in("ref_id", part), "bank matches") ?? [];
    for (const r of rows) taken.add(`${r.kind}:${r.ref_id}`);
  }
  return taken;
}

async function customerNames(db: Db, ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const part of chunks(Array.from(new Set(ids)), 150)) {
    const rows = check(await db.from("customers").select("id,name").in("id", part), "customers") ?? [];
    for (const c of rows) names.set(c.id, c.name);
  }
  return names;
}

const expenseLabel = (category: string, note: string | null) => `${category[0]?.toUpperCase() ?? ""}${category.slice(1)}${note ? `: ${note}` : ""}`;

/**
 * Customer payments and expenses dated around `from`..`to` (bank dates) that no bank line has been
 * checked against yet: what a statement for those days can be matched to.
 */
export async function loadSiteRecords(db: Db, from: string, to: string): Promise<SiteRecord[]> {
  const [quotesRes, expensesRes] = await Promise.all([
    db
      .from("quotes")
      .select("id,customer_id,price_total,fee_total,payment_method,paid_at")
      .gte("paid_at", `${addDays(from, -12)}T00:00:00Z`)
      .lt("paid_at", `${addDays(to, 4)}T00:00:00Z`)
      .order("paid_at", { ascending: true })
      .limit(1000),
    db.from("expenses").select("id,date,category,amount,note").gte("date", addDays(from, -5)).lte("date", addDays(to, 5)).order("date", { ascending: true }).limit(1000),
  ]);
  const quotes = check(quotesRes, "paid quotes") ?? [];
  const expenses = check(expensesRes, "expenses") ?? [];
  const [taken, names] = await Promise.all([
    alreadyMatched(db, [...quotes.map((q) => q.id), ...expenses.map((e) => e.id)]),
    customerNames(db, quotes.map((q) => q.customer_id)),
  ]);

  const records: SiteRecord[] = [];
  for (const q of quotes) {
    if (!q.paid_at || taken.has(`payment:${q.id}`)) continue;
    const price = Number(q.price_total);
    const net = Math.round((price - Number(q.fee_total)) * 100) / 100;
    records.push({
      kind: "payment",
      id: q.id,
      date: localDate(new Date(q.paid_at)),
      amounts: q.payment_method === "stripe" && net !== price ? [net, price] : [price],
      label: `${names.get(q.customer_id) ?? "Customer"}${q.payment_method ? ` · ${PAYMENT_METHOD_LABEL[q.payment_method].split(" ")[0].toLowerCase()}` : ""}`,
      method: q.payment_method,
    });
  }
  for (const e of expenses) {
    if (taken.has(`expense:${e.id}`)) continue;
    records.push({ kind: "expense", id: e.id, date: e.date, amounts: [Number(e.amount)], label: expenseLabel(e.category, e.note), method: null });
  }
  return records;
}

/** Confirmed quotes nobody has paid yet: a deposit for the same amount is probably one of these. */
export async function loadOwedQuotes(db: Db): Promise<{ id: string; name: string; amount: number }[]> {
  const quotes = check(await db.from("quotes").select("id,customer_id,price_total").eq("status", "accepted").is("paid_at", null).limit(300), "owed quotes") ?? [];
  const names = await customerNames(db, quotes.map((q) => q.customer_id));
  return quotes.map((q) => ({ id: q.id, name: names.get(q.customer_id) ?? "Customer", amount: Number(q.price_total) }));
}

/** What each checked bank line was matched to, as text ("Jane Doe · check"), keyed by bank line id. */
export async function loadMatchLabels(db: Db, lineIds: string[]): Promise<Map<string, string[]>> {
  const labels = new Map<string, string[]>();
  if (!lineIds.length) return labels;
  const matches: { transaction_id: string; kind: "payment" | "expense"; ref_id: string }[] = [];
  for (const part of chunks(lineIds, 150)) {
    matches.push(...(check(await db.from("bank_matches").select("transaction_id,kind,ref_id").in("transaction_id", part), "matches") ?? []));
  }
  const quoteIds = matches.filter((m) => m.kind === "payment").map((m) => m.ref_id);
  const expenseIds = matches.filter((m) => m.kind === "expense").map((m) => m.ref_id);
  const quoteLabel = new Map<string, string>();
  const expLabel = new Map<string, string>();
  for (const part of chunks(quoteIds, 150)) {
    const rows = check(await db.from("quotes").select("id,customer_id").in("id", part), "matched quotes") ?? [];
    const names = await customerNames(db, rows.map((r) => r.customer_id));
    for (const r of rows) quoteLabel.set(r.id, `${names.get(r.customer_id) ?? "Customer"}'s payment`);
  }
  for (const part of chunks(expenseIds, 150)) {
    const rows = check(await db.from("expenses").select("id,category,note").in("id", part), "matched expenses") ?? [];
    for (const r of rows) expLabel.set(r.id, expenseLabel(r.category, r.note));
  }
  for (const m of matches) {
    const text = m.kind === "payment" ? (quoteLabel.get(m.ref_id) ?? "A payment since deleted") : (expLabel.get(m.ref_id) ?? "An expense since deleted");
    labels.set(m.transaction_id, [...(labels.get(m.transaction_id) ?? []), text]);
  }
  return labels;
}
