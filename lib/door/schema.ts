/**
 * What `/door` sends: a booking (who, what, a real day and time) or a door that did not sell.
 * Pure: no I/O (unit-tested in door.test.ts).
 */
import { z } from "zod";
import { normalizePhone } from "../ops/phone";

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const rep = z.string().trim().regex(UUID_RE, "Pick your name.");

export const doorBookingSchema = z
  .object({
    rep,
    name: z.string().trim().min(2, "Enter the homeowner's name.").max(100, "Keep the name under 100 characters."),
    phone: z
      .string()
      .trim()
      .refine((v) => normalizePhone(v).length === 10, "Enter a 10-digit phone number.")
      .transform((v) => normalizePhone(v)),
    street: z.string().trim().min(3, "Enter the street address.").max(120, "Keep the street address under 120 characters."),
    city: z.string().trim().min(2, "Enter the town.").max(60, "Keep the town under 60 characters."),
    size: z.enum(["small", "medium", "large", "xl"], { message: "Pick the lawn size." }),
    services: z
      .array(z.string().regex(SLUG_RE, "That service isn't available."))
      .max(20)
      .transform((s) => Array.from(new Set(s))),
    /** Anything not on the list, in the rep's words. The owner prices it. */
    other: z.string().trim().max(500, "Keep it under 500 characters.").default(""),
    date: z.string().trim().regex(DATE_RE, "Pick a day."),
    time: z.string().trim().regex(TIME_RE, "Pick a time."),
  })
  .superRefine((d, ctx) => {
    if (d.services.length === 0 && d.other === "") {
      ctx.addIssue({ code: "custom", path: ["services"], message: "Pick a service, or write what they want under Other." });
    }
  });

export type DoorBookingData = z.output<typeof doorBookingSchema>;
export type DoorBookingInput = z.input<typeof doorBookingSchema>;

export const doorKnockSchema = z.object({
  rep,
  outcome: z.enum(["no_answer", "no_sale"]),
  /** Whatever was typed so far; may be empty. */
  address: z.string().trim().max(200).default(""),
  step: z.number().int().min(1).max(3),
});

export type DoorKnockInput = z.input<typeof doorKnockSchema>;

/** The first problem, in words the rep can act on. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check what you typed.";
}
