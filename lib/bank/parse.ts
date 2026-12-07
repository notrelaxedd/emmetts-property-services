/**
 * Reads a bank's "download transactions" CSV into plain lines. Pure: no I/O.
 * Banks all name their columns a little differently, so the header row is found by looking for a date
 * column plus either one amount column or a pair of money-out / money-in columns.
 */

export type ParsedLine = {
  /** Local "YYYY-MM-DD". */
  date: string;
  description: string;
  /** Dollars. Positive is money in, negative is money out. */
  amount: number;
};

export type ParseResult =
  | { ok: true; lines: ParsedLine[]; skipped: number }
  | { ok: false; reason: string };

/** Splits CSV text into rows of cells: quoted cells, doubled quotes and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "10/14/2026", "10/14/26" or "2026-10-14" → "2026-10-14". Null for anything else. */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  const us = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?!\d)/.exec(s);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (us) [m, d, y] = [Number(us[1]), Number(us[2]), Number(us[3].length === 2 ? `20${us[3]}` : us[3])];
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** "$1,234.50", "-12.00", "(12.00)" → dollars. Null when the cell is empty or not a number. */
export function parseAmount(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s);
  const digits = s.replace(/[^0-9.]/g, "");
  if (!digits || !/^\d*\.?\d*$/.test(digits)) return null;
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return Math.round((negative ? -n : n) * 100) / 100;
}

type Columns = { date: number; description: number; amount: number; out: number; in: number };

function findColumn(header: string[], patterns: RegExp[], not?: RegExp): number {
  for (const p of patterns) {
    const i = header.findIndex((h) => p.test(h) && !(not && not.test(h)));
    if (i >= 0) return i;
  }
  return -1;
}

function columnsOf(row: string[]): Columns | null {
  const header = row.map((c) => c.trim().toLowerCase());
  const date = findColumn(header, [/^post(ed|ing)? date$/, /^transaction date$/, /^date$/, /date/]);
  const amount = findColumn(header, [/^amount$/, /amount/], /balance/);
  const out = findColumn(header, [/debit/, /withdrawal/, /money out/, /paid out/]);
  const moneyIn = findColumn(header, [/credit/, /deposit/, /money in/, /paid in/]);
  const description = findColumn(header, [/^description$/, /description/, /memo/, /payee/, /merchant/, /^name$/, /details/]);
  if (date < 0 || description < 0) return null;
  if (amount < 0 && (out < 0 || moneyIn < 0)) return null;
  return { date, description, amount, out, in: moneyIn };
}

/**
 * Parses a statement. `flip` is for files that list spending as positive numbers (credit cards).
 * Rows without a readable date or amount (totals, pending lines, blank amounts) are skipped and counted.
 */
export function parseBankCsv(text: string, opts: { flip?: boolean } = {}): ParseResult {
  const rows = parseCsv(text);
  if (!rows.length) return { ok: false, reason: "That file is empty." };
  let headerAt = -1;
  let cols: Columns | null = null;
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    cols = columnsOf(rows[i]);
    if (cols) {
      headerAt = i;
      break;
    }
  }
  if (!cols) {
    return {
      ok: false,
      reason: "Couldn't find the Date, Description and Amount columns. Pick the statement as a PDF, or as a CSV with those columns.",
    };
  }

  const lines: ParsedLine[] = [];
  let skipped = 0;
  for (const row of rows.slice(headerAt + 1)) {
    const date = parseDate(row[cols.date] ?? "");
    let amount: number | null;
    if (cols.amount >= 0) amount = parseAmount(row[cols.amount] ?? "");
    else {
      const out = parseAmount(row[cols.out] ?? "");
      const moneyIn = parseAmount(row[cols.in] ?? "");
      amount = out === null && moneyIn === null ? null : Math.round((Math.abs(moneyIn ?? 0) - Math.abs(out ?? 0)) * 100) / 100;
    }
    if (!date || amount === null || amount === 0) {
      skipped++;
      continue;
    }
    lines.push({
      date,
      description: (row[cols.description] ?? "").replace(/\s+/g, " ").trim().slice(0, 300),
      amount: opts.flip ? -amount : amount,
    });
  }
  if (!lines.length) return { ok: false, reason: "No transactions found in that file." };
  return { ok: true, lines, skipped };
}

/**
 * One stable key per line, so importing a statement twice (or two statements that overlap) adds each
 * line once. Two identical lines on the same day are told apart by their order in the file.
 */
export function fingerprints(lines: ParsedLine[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.date}|${l.amount.toFixed(2)}|${l.description.toLowerCase()}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `${base}|${n}`;
  });
}

export type GuessedCategory = "fuel" | "equipment" | "supplies" | "ads" | "other";

const CATEGORY_HINTS: [GuessedCategory, RegExp][] = [
  ["fuel", /shell|exxon|mobil|\bbp\b|speedway|sunoco|marathon|chevron|circle k|sheetz|getgo|valero|citgo|gulf oil|fuel|gas station|\bgas\b/],
  ["ads", /facebook|facebk|\bmeta\b|instagram|google ads|nextdoor|vistaprint|yard sign|flyer|printing/],
  ["equipment", /stihl|husqvarna|toro|john deere|deere|echo |exmark|scag|kubota|mower|trailer|harbor freight|northern tool|tractor supply/],
  ["supplies", /home depot|lowe'?s|menards|ace hardware|walmart|wal-mart|amazon|amzn|mulch|seed|fertiliz|siteone|napa|autozone|o'?reilly/],
];

/** A first guess at the expense category from the bank's description. The owner can change it. */
export function guessCategory(description: string): GuessedCategory {
  const d = description.toLowerCase();
  for (const [category, hint] of CATEGORY_HINTS) if (hint.test(d)) return category;
  return "other";
}
