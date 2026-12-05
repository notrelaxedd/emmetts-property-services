/**
 * Crosschecks bank lines against what the site already knows. Pure: no I/O.
 *  - money out is checked against logged expenses
 *  - money in is checked against customer payments (paid quotes); one deposit can cover a few payments
 * Only "sure" matches are made here: the exact amount, close in date. Anything else waits for the owner.
 */

export type BankLine = { id: string; date: string; amount: number };

export type Candidate = {
  kind: "payment" | "expense";
  id: string;
  /** Local "YYYY-MM-DD": the day it was paid (payment) or dated (expense). */
  date: string;
  /** The amounts the bank might show, most likely first (a card payment lands net of the fee). */
  amounts: number[];
  label: string;
};

export type MatchRef = { kind: Candidate["kind"]; id: string; amount: number };
export type Match = { lineId: string; refs: MatchRef[] };

const cents = (n: number) => Math.round(n * 100);

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Days from the record's date to the bank's date (positive: the bank line came later). */
export function daysAfter(recordDate: string, bankDate: string): number {
  return dayNumber(bankDate) - dayNumber(recordDate);
}

/** An expense shows at the bank within a few days either side; a payment up to 10 days after it's recorded. */
export function inWindow(c: Candidate, line: BankLine): boolean {
  const gap = daysAfter(c.date, line.date);
  return c.kind === "expense" ? Math.abs(gap) <= 4 : gap >= -2 && gap <= 10;
}

const wants = (line: BankLine): Candidate["kind"] => (line.amount > 0 ? "payment" : "expense");

/** Records of the right kind, in the date window, for exactly this amount. Nearest date first. */
export function exactCandidates(line: BankLine, candidates: Candidate[]): Candidate[] {
  const target = cents(Math.abs(line.amount));
  return candidates
    .filter((c) => c.kind === wants(line) && inWindow(c, line) && c.amounts.some((a) => cents(a) === target))
    .sort((a, b) => Math.abs(daysAfter(a.date, line.date)) - Math.abs(daysAfter(b.date, line.date)));
}

/** Every way 2 to 4 of `pool` add up to `target` cents (stops after two: one is sure, two is unclear). */
function subsetsSumming(pool: Candidate[], target: number): Candidate[][] {
  const found: Candidate[][] = [];
  const walk = (start: number, left: number, picked: Candidate[]) => {
    if (found.length >= 2) return;
    if (left === 0 && picked.length >= 2) {
      found.push([...picked]);
      return;
    }
    if (left <= 0 || picked.length >= 4) return;
    for (let i = start; i < pool.length; i++) {
      picked.push(pool[i]);
      walk(i + 1, left - cents(pool[i].amounts[0]), picked);
      picked.pop();
      if (found.length >= 2) return;
    }
  };
  walk(0, target, []);
  return found;
}

/**
 * The sure matches. Each record is used once. A line with one exact record matches it (same amount twice
 * that week: the nearest date wins). A deposit with no single match is tried as the sum of 2 to 4
 * payments, and matched only when there's exactly one way to make it.
 */
export function autoMatch(lines: BankLine[], candidates: Candidate[]): Match[] {
  const used = new Set<string>();
  const key = (c: Candidate) => `${c.kind}:${c.id}`;
  const free = () => candidates.filter((c) => !used.has(key(c)));
  const sorted = [...lines].sort((a, b) => a.date.localeCompare(b.date));
  const matches: Match[] = [];
  const done = new Set<string>();

  for (const line of sorted) {
    const [best] = exactCandidates(line, free());
    if (!best) continue;
    used.add(key(best));
    done.add(line.id);
    matches.push({ lineId: line.id, refs: [{ kind: best.kind, id: best.id, amount: Math.abs(line.amount) }] });
  }

  for (const line of sorted) {
    if (done.has(line.id) || line.amount <= 0) continue;
    const pool = free()
      .filter((c) => c.kind === "payment" && inWindow(c, line))
      .slice(0, 14);
    const ways = subsetsSumming(pool, cents(line.amount));
    if (ways.length !== 1) continue;
    for (const c of ways[0]) used.add(key(c));
    matches.push({ lineId: line.id, refs: ways[0].map((c) => ({ kind: c.kind, id: c.id, amount: c.amounts[0] })) });
  }
  return matches;
}
