import { describe, expect, it } from "vitest";
import type { DoorHours } from "../db/types";
import { zonedToUtc } from "../scheduler/time";
import { cleanDoorPrices, doorMinutes, doorPriceFor, doorTotal } from "./pricing";
import { doorBookingSchema, doorKnockSchema } from "./schema";
import { doorDays, slotInterval, slotProblem, timeLabel } from "./slots";

// 2026-12-05 is a Saturday.
const NOW = zonedToUtc("2026-12-05", "12:00");
const HOURS: DoorHours = {
  "0": { start: "07:00", end: "17:30" },
  "1": { start: "15:30", end: "17:30" },
  "6": { start: "07:00", end: "17:30" },
};
const base = { now: NOW, hours: HOURS, slotStep: 30, daysAhead: 4, minutes: 60, busy: [] as { start: number; end: number }[] };

describe("doorDays", () => {
  it("lists only open days, with start times inside the hours", () => {
    const days = doorDays(base);
    expect(days.map((d) => d.date)).toEqual(["2026-12-05", "2026-12-06", "2026-12-07"]); // Sat, Sun, Mon; Tue is closed
    const mon = days[2];
    expect(mon.dow).toBe("Mon");
    expect(mon.slots.map((s) => s.time)).toEqual(["15:30", "16:00", "16:30", "17:00"]);
    expect(mon.free).toBe(4);
  });

  it("marks times that already passed today as not free", () => {
    const sat = doorDays(base)[0];
    expect(sat.slots.find((s) => s.time === "11:30")?.free).toBe(false);
    expect(sat.slots.find((s) => s.time === "12:00")?.free).toBe(false);
    expect(sat.slots.find((s) => s.time === "12:30")?.free).toBe(true);
  });

  it("blocks every start time whose job would overlap one on the calendar", () => {
    const busy = [slotInterval("2026-12-07", "16:00", 60)]; // Mon 4:00–5:00
    const mon = doorDays({ ...base, busy })[2];
    expect(mon.slots.map((s) => [s.time, s.free])).toEqual([
      ["15:30", false], // 3:30–4:30 runs into it
      ["16:00", false],
      ["16:30", false],
      ["17:00", true], // starts as it ends
    ]);
    expect(mon.free).toBe(1);
  });

  it("drops today once every time has gone", () => {
    const late = zonedToUtc("2026-12-05", "18:00");
    expect(doorDays({ ...base, now: late })[0].date).toBe("2026-12-06");
  });
});

describe("slotProblem", () => {
  const at = (date: string, time: string, busy = base.busy) => slotProblem({ now: NOW, hours: HOURS, minutes: 60, busy, date, time });
  it("accepts a free time and rejects everything else", () => {
    expect(at("2026-12-07", "16:00")).toBeNull();
    expect(at("2026-12-07", "09:00")).toMatch(/outside the hours/);
    expect(at("2026-12-08", "16:00")).toMatch(/outside the hours/); // closed day
    expect(at("2026-12-05", "08:00")).toMatch(/already passed/);
    expect(at("2026-12-07", "16:00", [slotInterval("2026-12-07", "16:30", 30)])).toMatch(/just taken/);
    expect(at("2026-12-07", "nope")).toBe("Pick a time.");
  });
});

describe("timeLabel", () => {
  it("formats 12-hour times", () => {
    expect([timeLabel("07:00"), timeLabel("12:00"), timeLabel("15:30"), timeLabel("00:15")]).toEqual(["7:00 am", "12:00 pm", "3:30 pm", "12:15 am"]);
  });
});

describe("door prices", () => {
  it("reads a size's price, or null when it is not set", () => {
    expect(doorPriceFor({ small: 30, medium: 40 }, "medium")).toBe(40);
    expect(doorPriceFor({ small: 30 }, "xl")).toBeNull();
    expect(doorPriceFor(null, "small")).toBeNull();
  });

  it("totals priced lines and flags the ones the owner prices", () => {
    expect(doorTotal([40, 30]).text).toBe("$70");
    expect(doorTotal([40, null])).toEqual({ known: 40, unpriced: 1, text: "$40 + quote on site" });
    expect(doorTotal([null]).text).toBe("Quote on site");
    expect(doorTotal([]).text).toBe("Nothing picked");
    expect(doorTotal([12.5]).text).toBe("$12.50");
  });

  it("cleans what the owner types", () => {
    expect(cleanDoorPrices({ small: "$30", medium: " 40.5 ", large: "", xl: "abc" })).toEqual({ small: 30, medium: 40.5 });
    expect(cleanDoorPrices({ small: -5, medium: 0, large: null })).toEqual({ medium: 0 });
  });

  it("estimates a longer job on a bigger lawn", () => {
    const rule = { base: 25, per_acre: 50, tree_cover: { none: 1, light: 1.15, medium: 1.35, heavy: 1.6 } };
    expect(doorMinutes(rule, "small")).toBe(30);
    expect(doorMinutes(rule, "xl")).toBeGreaterThan(doorMinutes(rule, "small"));
  });
});

describe("door schemas", () => {
  const valid = {
    rep: "0b7c2f1e-4a5d-4c3b-9e8f-1a2b3c4d5e6f",
    name: " Pat Neighbor ",
    phone: "(440) 823-5545",
    street: "123 Wooster Rd",
    city: "Rocky River",
    size: "medium" as const,
    services: ["lawn-mowing", "lawn-mowing", "edging"],
    date: "2026-12-07",
    time: "16:00",
  };

  it("accepts a booking and cleans it up", () => {
    const r = doorBookingSchema.parse(valid);
    expect(r.name).toBe("Pat Neighbor");
    expect(r.phone).toBe("4408235545");
    expect(r.services).toEqual(["lawn-mowing", "edging"]);
    expect(r.other).toBe("");
  });

  it("needs a service or Other, a real time and a real size", () => {
    expect(doorBookingSchema.safeParse({ ...valid, services: [] }).success).toBe(false);
    expect(doorBookingSchema.safeParse({ ...valid, services: [], other: "Junk out back" }).success).toBe(true);
    expect(doorBookingSchema.safeParse({ ...valid, time: "4pm" }).success).toBe(false);
    expect(doorBookingSchema.safeParse({ ...valid, size: "huge" }).success).toBe(false);
    expect(doorBookingSchema.safeParse({ ...valid, phone: "823-5545" }).success).toBe(false);
  });

  it("accepts a no-answer with nothing typed", () => {
    expect(doorKnockSchema.parse({ rep: valid.rep, outcome: "no_answer", step: 1 }).address).toBe("");
    expect(doorKnockSchema.safeParse({ rep: valid.rep, outcome: "sold", step: 1 }).success).toBe(false);
  });
});
