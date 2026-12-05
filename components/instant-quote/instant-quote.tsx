"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, Loader2, MapPin } from "lucide-react";
import { centerOnHouse, claimInstantQuote, getInstantQuote, locateAddress, type InstantFacts } from "@/app/actions/instant-quote";
import { PropertyMap, type MapTarget } from "@/components/instant-quote/property-map";
import { AddressAutocomplete, type PickedPlace } from "@/components/quote/address-autocomplete";
import { CallLink } from "@/components/site/call-link";
import { Button } from "@/components/ui/button";
import { content } from "@/lib/content";
import type { InstantLine } from "@/lib/instant-quote/pricing";
import { cn } from "@/lib/utils";

/**
 * The instant quote card. One thing on screen at a time, so there's always an obvious next press:
 *
 *   address → (the globe flies to the house) → services → measuring → price → name + phone → done
 *
 * The satellite picture on top is decoration; everything it shows is also said in the panel under it.
 * Works without Google autocomplete (the address is looked up on the server) and without WebGL
 * (a still photo replaces the globe).
 */

type Stage = "address" | "flying" | "services" | "analyzing" | "quote" | "done";
export type InstantQuoteService = { slug: string; name: string };

type Props = {
  services: InstantQuoteService[];
  /** Service slugs ticked to begin with (snow on the snow page). */
  defaultServices?: string[];
  /** Where the card is ("/snow"), recorded on the lead. */
  page: string;
  className?: string;
};

type Place = MapTarget & { address: string };
type Quote = { id: string | null; lines: InstantLine[]; facts: InstantFacts | null; demo: boolean };

const copy = content.instantQuote;
/** The measuring screen stays up at least this long, so the scan reads as work being done. */
const MIN_ANALYZE_MS = 3000;
const STEP_MS = 1100;

const STAGE_STEP: Record<Stage, number> = { address: 0, flying: 0, services: 1, analyzing: 2, quote: 2, done: 3 };

/** utm_* tags on the page's address (a flyer or hanger QR code, an ad), read when the visitor leaves their number. */
function utmFromAddressBar(): Record<string, string> | undefined {
  const params = new URLSearchParams(window.location.search);
  const out: Record<string, string> = {};
  for (const k of ["source", "medium", "campaign", "content", "term"]) {
    const v = params.get(`utm_${k}`);
    if (v) out[k] = v.slice(0, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const sqft = (n: number) => `${Math.round(n).toLocaleString("en-US")} sq ft`;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const fieldClass =
  "h-14 w-full rounded-full border-[1.5px] border-forest/30 bg-white px-6 text-[1.0625rem] text-forest shadow-none placeholder:text-forest-muted/80 focus-visible:border-forest";

export function InstantQuote({ services, defaultServices = [], page, className }: Props) {
  const [stage, setStage] = useState<Stage>("address");
  const [place, setPlace] = useState<Place | null>(null);
  const [selected, setSelected] = useState<string[]>(() => defaultServices.filter((s) => services.some((o) => o.slug === s)));
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [analyzeStep, setAnalyzeStep] = useState(0);
  const [fieldError, setFieldError] = useState<{ name?: string; phone?: string }>({});
  const [firstName, setFirstName] = useState("");

  const cityRef = useRef<HTMLInputElement>(null);
  const stateRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const firstRender = useRef(true);

  // Each new screen: move focus to its heading so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    headingRef.current?.focus({ preventScroll: true });
  }, [stage]);

  // The measuring checklist ticks down while the real work happens.
  useEffect(() => {
    if (stage !== "analyzing") return;
    setAnalyzeStep(0);
    const last = copy.analyzing.steps.length - 1;
    const timer = setInterval(() => setAnalyzeStep((s) => Math.min(last, s + 1)), STEP_MS);
    return () => clearInterval(timer);
  }, [stage]);

  const goTo = useCallback((p: Place) => {
    setError(null);
    setQuote(null);
    setPlace(p);
    setStage("flying");
  }, []);

  /** We have a spot from autocomplete; it can sit at the curb, so ask the server for the roof first. */
  const goToHouse = useCallback(
    async (p: Place) => {
      setBusy(true);
      setError(null);
      try {
        const house = await centerOnHouse(p);
        goTo({ ...p, lat: house.lat, lng: house.lng, lot: house.lot });
      } catch {
        goTo(p);
      } finally {
        setBusy(false);
      }
    },
    [goTo],
  );

  /** Google suggestion picked: we already have the spot, so go straight there. */
  const onPick = useCallback(
    (p: PickedPlace) => {
      if (p.lat === null || p.lng === null) return;
      const address = [p.street, p.city, [p.state, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      void goToHouse({ lat: p.lat, lng: p.lng, address });
    },
    [goToHouse],
  );

  async function submitAddress(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    const text = (k: string) => String(fd.get(k) ?? "").trim();
    const address = [text("street"), text("city"), [text("state"), text("zip")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    if (address.length < 5) {
      setError("Type your street address, like 123 Main St, Rocky River.");
      return;
    }
    // Autocomplete may already have filled in the spot (hidden lat / lng inputs).
    const lat = Number(text("lat") || NaN);
    const lng = Number(text("lng") || NaN);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      await goToHouse({ lat, lng, address });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const hit = await locateAddress({ address });
      if (!hit.ok) setError(hit.error);
      else goTo({ lat: hit.lat, lng: hit.lng, address: hit.address, lot: hit.lot });
    } catch {
      setError("We couldn't look that up just now. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const onArrive = useCallback(() => {
    if (stageRef.current === "flying") setStage("services");
  }, []);

  function toggle(slug: string) {
    setError(null);
    setSelected((cur) => (cur.includes(slug) ? cur.filter((s) => s !== slug) : [...cur, slug]));
  }

  async function runQuote() {
    if (!place || busy) return;
    if (selected.length === 0) {
      setError(copy.services.empty);
      return;
    }
    setBusy(true);
    setError(null);
    setStage("analyzing");
    try {
      const [res] = await Promise.all([
        getInstantQuote({ lat: place.lat, lng: place.lng, address: place.address, services: selected }),
        wait(MIN_ANALYZE_MS),
      ]);
      if (!res.ok) {
        setError(res.error);
        setStage("services");
      } else {
        setQuote({ id: res.id, lines: res.lines, facts: res.facts, demo: res.demo });
        setStage("quote");
      }
    } catch {
      setError("That took too long. Try again, or call us and we'll price it over the phone.");
      setStage("services");
    } finally {
      setBusy(false);
    }
  }

  async function submitContact(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!place || !quote || busy) return;
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get("name") ?? "").trim();
    const phone = String(fd.get("phone") ?? "").trim();
    const errs: { name?: string; phone?: string } = {};
    if (name.length < 2) errs.name = "Add your name.";
    if (phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").length !== 10) errs.phone = "Add a 10-digit phone number.";
    setFieldError(errs);
    if (errs.name || errs.phone) {
      (e.currentTarget.elements.namedItem(errs.name ? "name" : "phone") as HTMLInputElement | null)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await claimInstantQuote({
        id: quote.id,
        name,
        phone,
        address: place.address,
        lat: place.lat,
        lng: place.lng,
        services: quote.lines.map((l) => l.slug),
        company: String(fd.get("company") ?? ""),
        page,
        utm: utmFromAddressBar(),
      });
      if (!res.ok) {
        if (res.field) setFieldError({ [res.field]: res.error });
        else setError(res.error);
      } else {
        setFirstName(res.firstName);
        setStage("done");
      }
    } catch {
      setError("That didn't go through. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function startOver() {
    setPlace(null);
    setQuote(null);
    setError(null);
    setFieldError({});
    setStage("address");
  }

  const step = STAGE_STEP[stage];
  const oneTime = quote ? quote.lines.filter((l) => l.price !== null && !l.per) : [];
  const oneTimeTotal = oneTime.reduce((sum, l) => sum + (l.price ?? 0), 0);
  const anyPriced = quote ? quote.lines.some((l) => l.price !== null) : false;
  const heading = "font-heading text-xl font-extrabold uppercase leading-tight tracking-[-0.005em] text-forest outline-none sm:text-2xl";

  return (
    <div className={cn("overflow-hidden rounded-[1.75rem] bg-cream text-forest-body shadow-[0_30px_80px_-20px_rgba(0,0,0,0.55)] ring-1 ring-white/10", className)}>
      {/* ---- the picture ---- */}
      <div className="relative">
        <PropertyMap target={place} onArrive={onArrive} className="aspect-[4/3] w-full sm:aspect-[16/10]" />
        {stage === "analyzing" && (
          <div aria-hidden="true" className="iq-scan pointer-events-none absolute inset-0">
            <span className="iq-scan-line" />
            <span className="iq-corner left-4 top-4 border-l-2 border-t-2" />
            <span className="iq-corner right-4 top-4 border-r-2 border-t-2" />
            <span className="iq-corner bottom-4 left-4 border-b-2 border-l-2" />
            <span className="iq-corner bottom-4 right-4 border-b-2 border-r-2" />
          </div>
        )}
        {place && stage !== "flying" && (
          <p className="absolute left-3 top-3 flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-full bg-forest/85 px-3 py-1.5 text-[0.8125rem] font-medium text-cream backdrop-blur-sm">
            <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{place.address}</span>
          </p>
        )}
      </div>

      {/* ---- the panel ---- */}
      <div className="px-5 pb-6 pt-5 sm:px-7 sm:pb-7">
        {/* Where you are: three short bars and the step names. */}
        <ol className="mb-5 grid grid-cols-3 gap-2" aria-label="Steps">
          {copy.steps.map((label, i) => {
            const state = i < step ? "done" : i === step ? "current" : "todo";
            return (
              <li key={label} aria-current={state === "current" ? "step" : undefined}>
                <span className={cn("block h-1 rounded-full transition-colors duration-500", state === "todo" ? "bg-forest/15" : "bg-forest")} />
                <span
                  className={cn(
                    "mt-1.5 flex items-center gap-1 font-heading text-[0.6875rem] font-semibold uppercase tracking-[0.16em]",
                    state === "todo" ? "text-forest-muted" : "text-forest",
                  )}
                >
                  {state === "done" && <Check className="size-3" strokeWidth={3} aria-hidden="true" />}
                  {label}
                  {state === "done" && <span className="sr-only"> (done)</span>}
                </span>
              </li>
            );
          })}
        </ol>

        <div aria-live="polite">
          {stage === "address" && (
            <form onSubmit={submitAddress} noValidate>
              <h2 ref={headingRef} tabIndex={-1} className={heading}>
                {page === "/quote" ? copy.address.titleAnyService : copy.address.title}
              </h2>
              <label htmlFor="iq-street" className="sr-only">
                {copy.address.label}
              </label>
              <div className="mt-4">
                <AddressAutocomplete
                  id="iq-street"
                  placeholder={copy.address.placeholder}
                  autoComplete="street-address"
                  enterKeyHint="go"
                  className={fieldClass}
                  cityRef={cityRef}
                  stateRef={stateRef}
                  zipRef={zipRef}
                  onPick={onPick}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? "iq-error" : "iq-address-note"}
                />
                {/* Filled by autocomplete; typed addresses carry their own city and ZIP in the one box. */}
                <input ref={cityRef} type="hidden" name="city" />
                <input ref={stateRef} type="hidden" name="state" />
                <input ref={zipRef} type="hidden" name="zip" />
              </div>
              {error && <ErrorLine id="iq-error">{error}</ErrorLine>}
              <Button type="submit" variant="cta" size="cta" className="mt-4 w-full" disabled={busy}>
                {busy ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden="true" />
                    {copy.address.finding}
                  </>
                ) : (
                  <>
                    {copy.address.button}
                    <ArrowRight aria-hidden="true" />
                  </>
                )}
              </Button>
              <p id="iq-address-note" className="mt-3 text-center text-[0.875rem] text-forest-muted">
                {copy.address.note}
              </p>
            </form>
          )}

          {stage === "flying" && (
            <div className="py-4">
              <h2 ref={headingRef} tabIndex={-1} className={heading}>
                {copy.flying.title}
              </h2>
              <p className="mt-2 flex items-center gap-2 text-forest-body">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {copy.flying.note}
              </p>
            </div>
          )}

          {stage === "services" && (
            <div>
              <h2 ref={headingRef} tabIndex={-1} className={heading}>
                {copy.services.title}
              </h2>
              <ul className="mt-4 flex flex-wrap gap-2">
                {services.map((s) => {
                  const on = selected.includes(s.slug);
                  return (
                    <li key={s.slug}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(s.slug)}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] px-4 text-[0.9375rem] font-medium transition-colors",
                          on ? "border-forest bg-forest text-cream" : "border-forest/25 bg-white text-forest hover:border-forest",
                        )}
                      >
                        {on && <Check className="size-4" strokeWidth={2.5} aria-hidden="true" />}
                        {s.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {error && <ErrorLine id="iq-error">{error}</ErrorLine>}
              <Button type="button" variant="cta" size="cta" className="mt-5 w-full" onClick={runQuote} disabled={busy}>
                {copy.services.button}
                <ArrowRight aria-hidden="true" />
              </Button>
              <p className="mt-3 text-center">
                <button type="button" onClick={startOver} className="py-2 text-[0.875rem] text-forest-muted underline decoration-1 underline-offset-4 hover:text-forest">
                  {copy.services.change}
                </button>
              </p>
            </div>
          )}

          {stage === "analyzing" && (
            <div>
              <h2 ref={headingRef} tabIndex={-1} className={heading}>
                {copy.analyzing.title}
              </h2>
              <ul className="mt-4 space-y-2.5">
                {copy.analyzing.steps.map((label, i) => {
                  const state = i < analyzeStep ? "done" : i === analyzeStep ? "current" : "todo";
                  return (
                    <li key={label} className={cn("flex items-center gap-3", state === "todo" ? "text-forest-muted/70" : "text-forest")}>
                      <span className="flex size-5 shrink-0 items-center justify-center">
                        {state === "done" && <Check className="size-4" strokeWidth={2.5} aria-hidden="true" />}
                        {state === "current" && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                        {state === "todo" && <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
                      </span>
                      <span className={cn(state === "current" && "font-semibold")}>{label}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {stage === "quote" && quote && (
            <div>
              <h2 ref={headingRef} tabIndex={-1} className={heading}>
                {copy.quote.title}
              </h2>

              {quote.facts && (
                <p className="mt-2 text-[0.875rem] text-forest-muted">
                  {[
                    quote.facts.driveway_sqft > 0 && `${copy.measured.driveway} ${sqft(quote.facts.driveway_sqft)}`,
                    quote.facts.walkway_sqft > 0 && `${copy.measured.walks} ${sqft(quote.facts.walkway_sqft)}`,
                    quote.facts.lawn_sqft > 0 && `${copy.measured.lawn} ${sqft(quote.facts.lawn_sqft)}`,
                    quote.facts.beds_sqft > 0 && `${copy.measured.beds} ${sqft(quote.facts.beds_sqft)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
              {quote.demo && <p className="mt-2 rounded-md bg-maple/10 px-3 py-2 text-[0.8125rem] font-medium text-maple-ink">{copy.quote.demo}</p>}

              <ul className="mt-4 border-t border-forest/20">
                {quote.lines.map((line) => (
                  <li key={line.slug} className="flex items-baseline justify-between gap-4 border-b border-forest/20 py-3">
                    <span className="font-medium text-forest">{line.name}</span>
                    {line.price !== null ? (
                      <span className="whitespace-nowrap text-right">
                        <span className="font-heading text-xl font-extrabold text-forest">${line.price.toLocaleString("en-US")}</span>
                        {line.per && <span className="ml-1 text-[0.875rem] text-forest-muted">{line.per}</span>}
                      </span>
                    ) : (
                      <span className="whitespace-nowrap text-[0.9375rem] font-medium text-forest-muted">{copy.quote.unpriced}</span>
                    )}
                  </li>
                ))}
                {oneTime.length > 1 && (
                  <li className="flex items-baseline justify-between gap-4 py-3">
                    <span className="font-heading text-xs font-semibold uppercase tracking-[0.2em] text-forest">{copy.quote.totalLabel}</span>
                    <span className="font-heading text-xl font-extrabold text-forest">${oneTimeTotal.toLocaleString("en-US")}</span>
                  </li>
                )}
              </ul>
              {!anyPriced && <p className="mt-3 text-[0.9375rem] text-forest-body">{copy.quote.noneMeasured}</p>}
              {anyPriced && quote.lines.some((l) => l.price === null) && (
                <p className="mt-3 text-[0.875rem] text-forest-muted">{copy.quote.unpricedNote}</p>
              )}

              <form onSubmit={submitContact} noValidate className="mt-5">
                <h3 className="font-heading text-sm font-bold uppercase tracking-[0.1em] text-forest">{copy.quote.formTitle}</h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="iq-name" className="sr-only">
                      {copy.quote.name}
                    </label>
                    <input
                      id="iq-name"
                      name="name"
                      type="text"
                      autoComplete="name"
                      placeholder={copy.quote.name}
                      className={cn(fieldClass, fieldError.name && "border-destructive")}
                      aria-invalid={fieldError.name ? true : undefined}
                      aria-describedby={fieldError.name ? "iq-name-error" : undefined}
                    />
                    {fieldError.name && <ErrorLine id="iq-name-error">{fieldError.name}</ErrorLine>}
                  </div>
                  <div>
                    <label htmlFor="iq-phone" className="sr-only">
                      {copy.quote.phone}
                    </label>
                    <input
                      id="iq-phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder={copy.quote.phone}
                      className={cn(fieldClass, fieldError.phone && "border-destructive")}
                      aria-invalid={fieldError.phone ? true : undefined}
                      aria-describedby={fieldError.phone ? "iq-phone-error" : undefined}
                    />
                    {fieldError.phone && <ErrorLine id="iq-phone-error">{fieldError.phone}</ErrorLine>}
                  </div>
                </div>
                {/* Bots fill this; people never see it. */}
                <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
                  <label>
                    Company
                    <input type="text" name="company" tabIndex={-1} autoComplete="off" defaultValue="" />
                  </label>
                </div>
                {error && <ErrorLine id="iq-error">{error}</ErrorLine>}
                <Button type="submit" variant="cta" size="cta" className="mt-4 w-full" disabled={busy}>
                  {busy ? (
                    <>
                      <Loader2 className="animate-spin" aria-hidden="true" />
                      {copy.quote.sending}
                    </>
                  ) : (
                    <>
                      {copy.quote.button}
                      <ArrowRight aria-hidden="true" />
                    </>
                  )}
                </Button>
              </form>
              <p className="mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStage("services");
                  }}
                  className="py-2 text-[0.875rem] text-forest-muted underline decoration-1 underline-offset-4 hover:text-forest"
                >
                  {copy.quote.edit}
                </button>
              </p>
            </div>
          )}

          {stage === "done" && (
            <div className="py-2">
              <span className="flex size-11 items-center justify-center rounded-full bg-forest text-cream">
                <Check className="size-5" strokeWidth={2.5} aria-hidden="true" />
              </span>
              <h2 ref={headingRef} tabIndex={-1} className={cn(heading, "mt-4")}>
                {copy.done.title(firstName)}
              </h2>
              <p className="mt-2 text-forest-body">{copy.done.body}</p>
              <CallLink prompt={content.cta.callAlt} className="mt-3" />
              <button type="button" onClick={startOver} className="mt-1 py-2 text-[0.875rem] text-forest-muted underline decoration-1 underline-offset-4 hover:text-forest">
                {copy.done.again}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ErrorLine({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-2 text-[0.9375rem] font-medium text-destructive">
      {children}
    </p>
  );
}
