"use client";

import * as React from "react";
import { Check, Loader2, RefreshCw } from "lucide-react";
import { bookDoorJob, getDoorDays, getDoorLawn, logDoorKnock } from "@/app/actions/door";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import type { DoorSize } from "@/lib/db/types";
import type { DoorServiceOption } from "@/lib/door/booking";
import type { DoorLawn } from "@/lib/door/lawn";
import { DOOR_SIZES, doorPriceFor, doorTotal } from "@/lib/door/pricing";
import type { DoorDay } from "@/lib/door/slots";
import { DOOR_DEFAULT_CITY } from "@/lib/door-schema";
import { normalizePhone } from "@/lib/ops/phone";
import { cn } from "@/lib/utils";

type Rep = { id: string; name: string };
type Step = 1 | 2 | 3;
type Done = { kind: "booked"; summary: string; total: string; when: string; held: boolean } | { kind: "no_answer" | "no_sale"; address: string };

const TOWNS = ["Rocky River", "Westlake", "Bay Village", "Lakewood"];
const STEP_TITLES: Record<Step, string> = { 1: "Who's at the door?", 2: "What do they want?", 3: "Pick a free time" };
/** How often the open times are re-read while the rep is on step 3. */
const REFRESH_MS = 30_000;
/** How long the rep must stop typing the address before the county lawn size is looked up. */
const LAWN_WAIT_MS = 600;
/** What the county says about the typed address. `manual`: the rep overrode it. */
type LawnState = { status: "idle" | "looking" | "missing" } | { status: "found" | "manual"; lawn: DoorLawn };

/** The rep's pick is kept on their phone so they only choose it once. */
const REP_KEY = "eod-door-rep-id";
function readRep(): string {
  try {
    return window.localStorage.getItem(REP_KEY) ?? "";
  } catch {
    return "";
  }
}
function saveRep(id: string) {
  try {
    window.localStorage.setItem(REP_KEY, id);
  } catch {
    // Private mode etc.: they'll just pick it again next time.
  }
}

const EMPTY = { name: "", phone: "", street: "", city: DOOR_DEFAULT_CITY, size: "medium" as DoorSize, picked: [] as string[], otherOn: false, other: "" };

const sizeLabel = (size: DoorSize) => DOOR_SIZES.find((s) => s.key === size)?.label ?? size;

const choice = (on: boolean) =>
  cn(
    "rounded-md border text-base font-semibold shadow-sm transition-colors",
    on ? "border-ink bg-ink text-white" : "border-input bg-white text-ink",
  );

export function DoorFlow({ services, reps }: { services: DoorServiceOption[]; reps: Rep[] }) {
  const [rep, setRep] = React.useState("");
  const [step, setStep] = React.useState<Step>(1);
  const [form, setForm] = React.useState(EMPTY);
  const [date, setDate] = React.useState("");
  const [time, setTime] = React.useState("");
  const [days, setDays] = React.useState<DoorDay[] | null>(null);
  const [loadingDays, setLoadingDays] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"book" | "no_answer" | "no_sale" | null>(null);
  const [done, setDone] = React.useState<Done | null>(null);
  const [lawn, setLawn] = React.useState<LawnState>({ status: "idle" });

  // Lawn size comes from the county parcel for the typed address. Runs once the rep stops typing; a
  // stale answer (they kept typing) is thrown away.
  const street = form.street.trim();
  const city = form.city.trim();
  React.useEffect(() => {
    if (!/^\d+\s+\S{2,}/.test(street) || city.length < 2) return setLawn({ status: "idle" });
    let stale = false;
    const id = window.setTimeout(async () => {
      setLawn({ status: "looking" });
      const res = await getDoorLawn(street, city).catch(() => ({ lawn: null }));
      if (stale) return;
      const found = res.lawn;
      if (!found) return setLawn({ status: "missing" });
      setLawn({ status: "found", lawn: found });
      setForm((f) => ({ ...f, size: found.size }));
    }, LAWN_WAIT_MS);
    return () => {
      stale = true;
      window.clearTimeout(id);
    };
  }, [street, city]);

  function pickSize(size: DoorSize) {
    setForm((f) => ({ ...f, size }));
    setLawn((l) => (l.status === "found" || l.status === "manual" ? { status: size === l.lawn.size ? "found" : "manual", lawn: l.lawn } : l));
  }

  // localStorage isn't there during server render: pick the saved name after mount, if they're still on the list.
  React.useEffect(() => {
    const saved = readRep();
    if (reps.some((r) => r.id === saved)) setRep(saved);
  }, [reps]);

  const set = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) => setForm((f) => ({ ...f, [key]: value }));

  const picked = services.filter((s) => form.picked.includes(s.slug));
  const other = form.otherOn ? form.other.trim() : "";
  const total = doorTotal([...picked.map((s) => doorPriceFor(s.prices, form.size)), ...(other ? [null] : [])]);
  // Same sum the server makes: each service's minutes for this lawn size, an hour for "Other".
  const minutes = picked.reduce((sum, s) => sum + s.minutes[form.size], 0) + (other ? 60 : 0);

  const loadDays = React.useCallback(async (jobMinutes: number, quiet = false) => {
    if (!quiet) setLoadingDays(true);
    const res = await getDoorDays(jobMinutes);
    setLoadingDays(false);
    if (!res.ok) {
      if (!quiet) setError(res.reason);
      return;
    }
    setDays(res.days);
    setDate((d) => (res.days.some((x) => x.date === d) ? d : (res.days.find((x) => x.free > 0) ?? res.days[0])?.date ?? ""));
    // A time someone else just took is dropped, so the rep can't book it.
    setTime((t) => t);
  }, []);

  React.useEffect(() => {
    if (step !== 3 || done) return;
    void loadDays(minutes);
    const id = window.setInterval(() => void loadDays(minutes, true), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [step, done, minutes, loadDays]);

  const day = days?.find((d) => d.date === date) ?? null;
  const slot = day?.slots.find((s) => s.time === time) ?? null;
  // The picked time went while we were looking at it.
  React.useEffect(() => {
    if (time && day && (!slot || !slot.free)) {
      setTime("");
      setError("That time was just taken. Pick another.");
    }
  }, [time, day, slot]);

  function stepProblem(): string | null {
    if (!rep) return "Pick your name at the top first.";
    if (step === 1) {
      if (form.street.trim().length < 3) return "Enter the street address.";
      if (form.city.trim().length < 2) return "Enter the town.";
      if (form.name.trim().length < 2) return "Enter the homeowner's name.";
      if (normalizePhone(form.phone).length !== 10) return "Enter a 10-digit phone number.";
    }
    if (step === 2 && picked.length === 0 && !other) return "Pick a service, or write what they want under Other.";
    if (step === 3 && !time) return "Pick a time.";
    return null;
  }

  async function next() {
    const problem = stepProblem();
    if (problem) return setError(problem);
    setError(null);
    if (step < 3) return setStep((step + 1) as Step);
    setBusy("book");
    const res = await bookDoorJob({ rep, name: form.name, phone: form.phone, street: form.street, city: form.city, size: form.size, services: form.picked, other, date, time });
    setBusy(null);
    if (res.ok) return setDone({ kind: "booked", summary: res.summary, total: res.total, when: res.when, held: res.held });
    setError(res.reason);
    if (res.field === "rep") setRep("");
    if (res.field === "services") setStep(2);
    if (res.taken) {
      setTime("");
      void loadDays(minutes, true);
    }
  }

  async function knock(outcome: "no_answer" | "no_sale") {
    if (!rep) return setError("Pick your name at the top first.");
    setError(null);
    setBusy(outcome);
    const address = form.street.trim() ? `${form.street.trim()}, ${form.city.trim()}` : "";
    const res = await logDoorKnock({ rep, outcome, address, step });
    setBusy(null);
    if (!res.ok) return setError(res.reason);
    setDone({ kind: outcome, address });
  }

  function nextDoor() {
    setDone(null);
    setForm({ ...EMPTY, city: form.city || DOOR_DEFAULT_CITY });
    setStep(1);
    setDate("");
    setTime("");
    setDays(null);
    setError(null);
  }

  if (done) {
    const booked = done.kind === "booked";
    return (
      <div role="status" className="space-y-4 rounded-lg border border-ink/10 bg-white p-5 text-center shadow-sm">
        <Check className="mx-auto size-10 rounded-full bg-ink p-2 text-white" aria-hidden="true" />
        <p className="text-2xl font-bold text-ink">{booked ? "Job booked" : done.kind === "no_answer" ? "No answer logged" : "No sale logged"}</p>
        {done.kind === "booked" ? (
          <>
            <p className="text-base text-ink">{done.summary}</p>
            <p className="text-base font-semibold text-ink">
              {done.when} · {done.total}
            </p>
            <p className="text-sm text-ink-muted">
              {done.held
                ? "That time is now blocked on the schedule, so nobody else can book it. Caden or Emmett will call them to confirm."
                : "The sale is saved, but the time couldn't be held. Caden or Emmett will call them to set the day."}
            </p>
          </>
        ) : (
          <p className="text-sm text-ink-muted">{done.address ? `${done.address} is saved to your doors for today.` : "Saved to your doors for today."}</p>
        )}
        <Button type="button" className="h-14 w-full text-base" onClick={nextDoor}>
          Next door
        </Button>
      </div>
    );
  }

  const working = busy !== null;
  const nextLabel = step === 1 ? "Next: services" : step === 2 ? "Next: schedule" : time && day ? `Book ${day.dow} at ${slot?.label ?? ""}` : "Pick a time to book";

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink-muted">Step {step} of 3</p>
          <div className="mt-2 grid grid-cols-3 gap-1.5" aria-hidden="true">
            {[1, 2, 3].map((n) => (
              <div key={n} className={cn("h-1.5 rounded-full", n <= step ? "bg-ink" : "bg-ink/15")} />
            ))}
          </div>
        </div>
        <div className="w-40">
          <Label htmlFor="door-rep" className="sr-only">
            Your name
          </Label>
          <NativeSelect
            id="door-rep"
            className="h-11 text-base"
            value={rep}
            onChange={(e) => {
              setRep(e.target.value);
              saveRep(e.target.value);
              setError(null);
            }}
          >
            <option value="" disabled>
              {reps.length ? "Your name" : "No reps yet"}
            </option>
            {reps.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      <h1 className="text-2xl font-bold text-ink">{STEP_TITLES[step]}</h1>

      {step === 1 ? (
        <div className="space-y-4">
          <div>
            <Label htmlFor="door-street">Street address</Label>
            <Input id="door-street" className="mt-1 h-12 text-base" autoComplete="off" placeholder="123 Wooster Rd" value={form.street} onChange={(e) => set("street", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="door-city">Town</Label>
            <Input id="door-city" className="mt-1 h-12 text-base" list="door-towns" autoComplete="off" value={form.city} onChange={(e) => set("city", e.target.value)} />
            <datalist id="door-towns">
              {TOWNS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </div>
          <div>
            <Label htmlFor="door-name">Homeowner name</Label>
            <Input id="door-name" className="mt-1 h-12 text-base" autoComplete="off" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="door-phone">Phone</Label>
            <Input id="door-phone" className="mt-1 h-12 text-base" type="tel" inputMode="tel" autoComplete="off" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </div>
          <fieldset>
            <legend className="text-sm font-medium text-ink">Lawn size</legend>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {DOOR_SIZES.map((s) => (
                <button key={s.key} type="button" aria-pressed={form.size === s.key} onClick={() => pickSize(s.key)} className={cn(choice(form.size === s.key), "h-12")}>
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-ink-muted" aria-live="polite">
              {lawn.status === "looking" ? (
                "Looking up the lawn in county records…"
              ) : lawn.status === "found" ? (
                <>
                  <span className="font-semibold text-ink">{sizeLabel(lawn.lawn.size)}</span>: about {lawn.lawn.sqft.toLocaleString("en-US")} sq ft of lawn,{" "}
                  {lawn.lawn.source === "traced" ? "measured on the map" : "from county records"}. Tap another size if it looks wrong.
                </>
              ) : lawn.status === "manual" ? (
                <>
                  You picked {sizeLabel(form.size)}. County records say {sizeLabel(lawn.lawn.size)} (about {lawn.lawn.sqft.toLocaleString("en-US")} sq ft).
                </>
              ) : (
                <>
                  {lawn.status === "missing" ? "This address isn't in county records. Pick the size by eye: " : ""}
                  {DOOR_SIZES.find((s) => s.key === form.size)?.hint}
                </>
              )}
            </p>
          </fieldset>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="space-y-3">
          <div className="grid gap-2">
            {services.map((s) => {
              const on = form.picked.includes(s.slug);
              const price = doorPriceFor(s.prices, form.size);
              return (
                <button
                  key={s.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set("picked", on ? form.picked.filter((x) => x !== s.slug) : [...form.picked, s.slug])}
                  className={cn("flex min-h-14 items-center gap-3 rounded-md border-2 bg-white px-3 py-2 text-left shadow-sm", on ? "border-ink bg-ink/5" : "border-input")}
                >
                  <span className={cn("flex size-6 shrink-0 items-center justify-center rounded border-2", on ? "border-ink bg-ink text-white" : "border-ink/40")}>
                    {on ? <Check className="size-4" aria-hidden="true" /> : null}
                  </span>
                  <span className="flex-1 text-base font-semibold text-ink">{s.name}</span>
                  <span className="whitespace-nowrap text-sm font-semibold text-ink-body">{price === null ? "Quote on site" : `$${price}`}</span>
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={form.otherOn}
              onClick={() => set("otherOn", !form.otherOn)}
              className={cn("flex min-h-14 items-center gap-3 rounded-md border-2 bg-white px-3 py-2 text-left shadow-sm", form.otherOn ? "border-ink bg-ink/5" : "border-input")}
            >
              <span className={cn("flex size-6 shrink-0 items-center justify-center rounded border-2", form.otherOn ? "border-ink bg-ink text-white" : "border-ink/40")}>
                {form.otherOn ? <Check className="size-4" aria-hidden="true" /> : null}
              </span>
              <span className="flex-1 text-base font-semibold text-ink">Other</span>
              <span className="whitespace-nowrap text-sm font-semibold text-ink-body">Quote on site</span>
            </button>
            {form.otherOn ? (
              <div>
                <Label htmlFor="door-other" className="sr-only">
                  What else do they want?
                </Label>
                <Textarea id="door-other" className="min-h-20 text-base" placeholder="Junk removal in the backyard, gutters on the garage…" maxLength={500} value={form.other} onChange={(e) => set("other", e.target.value)} />
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-3 rounded-md border border-ink/10 bg-white px-3 py-3 text-base shadow-sm">
            <span className="text-ink-body">
              {picked.length + (other ? 1 : 0)} picked, {DOOR_SIZES.find((s) => s.key === form.size)?.label} lawn
            </span>
            <strong className="text-right text-ink">{total.text}</strong>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink-muted">Live from the schedule. Booked times can&apos;t be picked.</p>
            <Button type="button" variant="outline" className="h-11 shrink-0" onClick={() => void loadDays(minutes)} disabled={loadingDays}>
              {loadingDays ? <Loader2 className="animate-spin" aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
              Refresh
            </Button>
          </div>
          {days === null ? (
            <p className="py-8 text-center text-sm text-ink-muted">{loadingDays ? "Loading the schedule…" : "The schedule didn't load. Tap Refresh."}</p>
          ) : days.length === 0 ? (
            <p className="rounded-md border border-ink/10 bg-white p-4 text-sm text-ink-body">No bookable days are set up. Ask Caden or Emmett to set the hours.</p>
          ) : (
            <>
              <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
                {days.map((d) => {
                  const on = d.date === date;
                  return (
                    <button
                      key={d.date}
                      type="button"
                      aria-pressed={on}
                      aria-label={`${d.label}, ${d.free ? `${d.free} free` : "full"}`}
                      onClick={() => {
                        setDate(d.date);
                        setTime("");
                        setError(null);
                      }}
                      className={cn(choice(on), "flex h-[4.5rem] w-14 shrink-0 flex-col items-center justify-center gap-0.5 text-xs")}
                    >
                      {d.dow}
                      <span className="text-lg font-bold leading-none">{d.day}</span>
                      <span className="font-medium">{d.free ? `${d.free} free` : "Full"}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-sm font-semibold text-ink">{day?.label}</p>
              <div className="grid grid-cols-3 gap-2">
                {day?.slots.map((s) => {
                  const on = s.time === time;
                  return (
                    <button
                      key={s.time}
                      type="button"
                      aria-pressed={on}
                      disabled={!s.free}
                      onClick={() => {
                        setTime(s.time);
                        setError(null);
                      }}
                      className={cn("flex h-14 flex-col items-center justify-center", s.free ? choice(on) : "rounded-md border border-ink/10 bg-ink/10 text-base font-semibold text-ink-muted")}
                    >
                      {s.label}
                      <span className="text-xs font-medium">{s.free ? "Free" : "Booked"}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <div className="flex items-center justify-between gap-3 rounded-md border border-ink/10 bg-white px-3 py-3 text-base shadow-sm">
            <span className="text-ink-body">{form.name.trim() || "Homeowner"}</span>
            <strong className="text-right text-ink">{total.text}</strong>
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <div className="space-y-2.5">
        <div className="flex gap-2.5">
          {step > 1 ? (
            <Button
              type="button"
              variant="outline"
              className="h-14 w-24 text-base"
              disabled={working}
              onClick={() => {
                setError(null);
                setStep((step - 1) as Step);
              }}
            >
              Back
            </Button>
          ) : null}
          <Button type="button" className="h-14 flex-1 text-base" disabled={working} onClick={() => void next()}>
            {busy === "book" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            {busy === "book" ? "Booking…" : nextLabel}
          </Button>
        </div>
        <div className="flex gap-2.5">
          {step === 1 ? (
            <Button type="button" variant="outline" className="h-12 flex-1 text-base" disabled={working} onClick={() => void knock("no_answer")}>
              {busy === "no_answer" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              No answer
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="h-12 flex-1 text-base" disabled={working} onClick={() => void knock("no_sale")}>
            {busy === "no_sale" ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
            End of sale / No sale
          </Button>
        </div>
      </div>
    </div>
  );
}
