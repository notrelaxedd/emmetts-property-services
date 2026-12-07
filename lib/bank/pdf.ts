/**
 * Turns a statement PDF, as read by lib/ai/claude.ts `readBankStatement`, into bank lines. Pure: no I/O.
 * The reading is checked against the statement's own beginning and ending balance, so a missed or
 * misread line shows up as a difference instead of going in quietly.
 */
import { parseDate, type ParsedLine } from "./parse";

/** What `readBankStatement` returns (lib/ai/schemas.ts `BankStatementOutput`). */
export type StatementReading = {
  account_kind: "bank" | "credit_card";
  account_last4: string | null;
  opening_balance: number | null;
  closing_balance: number | null;
  lines: { date: string; description: string; amount: number }[];
};

export type Balance =
  /** The lines add up to the change between the statement's beginning and ending balance. */
  | { status: "agrees" }
  /** They don't: `difference` is how many dollars the lines are off by (positive: the lines total too much). */
  | { status: "off"; difference: number }
  /** The statement printed no balances to check against (or covers several accounts). */
  | { status: "unknown" };

export type StatementResult =
  | { ok: true; lines: ParsedLine[]; skipped: number; last4: string; balance: Balance }
  | { ok: false; reason: string };

const cents = (n: number) => Math.round(n * 100);

/** True when the bytes start like a PDF ("%PDF-", allowing a little junk before it). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = Array.from(bytes.subarray(0, 1024), (b) => String.fromCharCode(b)).join("");
  return head.includes("%PDF-");
}

function checkBalance(reading: StatementReading, lines: ParsedLine[]): Balance {
  const { opening_balance: open, closing_balance: close } = reading;
  if (open === null || close === null || !Number.isFinite(open) || !Number.isFinite(close)) return { status: "unknown" };
  const total = lines.reduce((sum, l) => sum + cents(l.amount), 0);
  // A card's balance is what is owed, so money out (negative here) makes it go up.
  const expected = reading.account_kind === "credit_card" ? cents(open) - cents(close) : cents(close) - cents(open);
  return total === expected ? { status: "agrees" } : { status: "off", difference: (total - expected) / 100 };
}

/** Cleans the lines read off a statement PDF and checks them against its balances. */
export function statementLines(reading: StatementReading): StatementResult {
  const lines: ParsedLine[] = [];
  let skipped = 0;
  for (const raw of reading.lines) {
    const date = parseDate(raw.date);
    const amount = Number.isFinite(raw.amount) ? Math.round(raw.amount * 100) / 100 : 0;
    if (!date || amount === 0 || Math.abs(amount) >= 10_000_000) {
      skipped++;
      continue;
    }
    lines.push({ date, description: raw.description.replace(/\s+/g, " ").trim().slice(0, 300), amount });
  }
  if (!lines.length) return { ok: false, reason: "Couldn't find any transactions in that PDF. Make sure it's a bank or credit card statement." };
  const digits = (reading.account_last4 ?? "").replace(/\D/g, "");
  return { ok: true, lines, skipped, last4: digits.slice(-4), balance: checkBalance(reading, lines) };
}

/**
 * One stable key per line of a PDF statement, so importing the same statement twice adds each line once.
 * Unlike a CSV's key (parse.ts `fingerprints`) the description is left out: it is read off the page and
 * can come back worded slightly differently on a second reading. The account's last four digits keep two
 * accounts apart; identical lines on one day are told apart by their count.
 */
export function statementFingerprints(lines: ParsedLine[], last4: string): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `pdf|${last4}|${l.date}|${l.amount.toFixed(2)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}
