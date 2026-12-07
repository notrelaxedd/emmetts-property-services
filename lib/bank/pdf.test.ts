import { describe, expect, it } from "vitest";
import { parseDate } from "./parse";
import { looksLikePdf, statementFingerprints, statementLines, type StatementReading } from "./pdf";

const reading = (over: Partial<StatementReading> = {}): StatementReading => ({
  account_kind: "bank",
  account_last4: "4321",
  opening_balance: 1000,
  closing_balance: 1139.5,
  lines: [
    { date: "2026-11-03", description: "DEPOSIT", amount: 250 },
    { date: "2026-11-05", description: "SHELL  OIL   5551", amount: -60.5 },
    { date: "2026-11-05", description: "Check 1042", amount: -50 },
  ],
  ...over,
});

describe("statementLines", () => {
  it("cleans the lines and agrees with the statement's balances", () => {
    const r = statementLines(reading());
    expect(r).toEqual({
      ok: true,
      skipped: 0,
      last4: "4321",
      balance: { status: "agrees" },
      lines: [
        { date: "2026-11-03", description: "DEPOSIT", amount: 250 },
        { date: "2026-11-05", description: "SHELL OIL 5551", amount: -60.5 },
        { date: "2026-11-05", description: "Check 1042", amount: -50 },
      ],
    });
  });

  it("reports how far off the lines are when one was missed", () => {
    const r = statementLines(reading({ closing_balance: 1119.5 }));
    expect(r.ok && r.balance).toEqual({ status: "off", difference: 20 });
  });

  it("checks a credit card the other way round: spending raises the balance owed", () => {
    const r = statementLines(
      reading({
        account_kind: "credit_card",
        opening_balance: 200,
        closing_balance: 180.25,
        lines: [
          { date: "2026-11-02", description: "HOME DEPOT", amount: -80.25 },
          { date: "2026-11-10", description: "PAYMENT THANK YOU", amount: 100 },
        ],
      }),
    );
    expect(r.ok && r.balance).toEqual({ status: "agrees" });
  });

  it("can't check without both balances", () => {
    const r = statementLines(reading({ opening_balance: null }));
    expect(r.ok && r.balance).toEqual({ status: "unknown" });
  });

  it("skips rows with no usable date or amount", () => {
    const r = statementLines(
      reading({
        opening_balance: null,
        lines: [
          { date: "11/03/2026", description: "DEPOSIT", amount: 250 },
          { date: "Total", description: "Total deposits", amount: 250 },
          { date: "2026-11-04", description: "Zero", amount: 0 },
        ],
      }),
    );
    expect(r.ok && [r.lines.length, r.skipped, r.lines[0].date]).toEqual([1, 2, "2026-11-03"]);
  });

  it("fails when nothing could be read", () => {
    expect(statementLines(reading({ lines: [] })).ok).toBe(false);
  });

  it("keeps only the last four digits of the account", () => {
    const r = statementLines(reading({ account_last4: "xxxx-xx-98765" }));
    expect(r.ok && r.last4).toBe("8765");
  });
});

describe("statementFingerprints", () => {
  const lines = [
    { date: "2026-11-05", description: "SHELL OIL", amount: -20 },
    { date: "2026-11-05", description: "SPEEDWAY", amount: -20 },
    { date: "2026-11-06", description: "DEPOSIT", amount: 20 },
  ];

  it("tells identical amounts on one day apart, whatever the description says", () => {
    const keys = statementFingerprints(lines, "4321");
    expect(keys).toEqual(["pdf|4321|2026-11-05|-20.00|0", "pdf|4321|2026-11-05|-20.00|1", "pdf|4321|2026-11-06|20.00|0"]);
    const reworded = lines.map((l) => ({ ...l, description: `${l.description} #2` }));
    expect(statementFingerprints(reworded, "4321")).toEqual(keys);
  });

  it("keeps two accounts apart", () => {
    expect(statementFingerprints(lines, "4321")[0]).not.toBe(statementFingerprints(lines, "9999")[0]);
  });
});

describe("looksLikePdf", () => {
  it("spots the PDF header", () => {
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7\n..."))).toBe(true);
    expect(looksLikePdf(new TextEncoder().encode("Date,Description,Amount\n"))).toBe(false);
  });
});

describe("parseDate", () => {
  it("reads four-digit and two-digit years", () => {
    expect(parseDate("10/14/2026")).toBe("2026-10-14");
    expect(parseDate("10/14/26")).toBe("2026-10-14");
    expect(parseDate("2026-10-14")).toBe("2026-10-14");
    expect(parseDate("Total")).toBeNull();
  });
});
