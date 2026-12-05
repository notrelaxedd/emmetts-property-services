-- =============================================================================
-- 20261205000200 — Instant quote: the owner's itemized breakdown.
--   instant_quotes.breakdown  { model, reused, items: [{ part, label, amount, how }],
--                               pricing: [{ slug, name, price, per, basis, amount, rate, min, raw, rule }] }
--   items   = every piece of the property the model measured and how it got the number.
--   pricing = the arithmetic behind each price at the rates in force when the quote was shown.
-- Null on rows saved before this column existed. Shown on /admin/website; never sent to the visitor.
-- =============================================================================

alter table public.instant_quotes add column if not exists breakdown jsonb;

comment on column public.instant_quotes.breakdown is 'Owner-only itemized breakdown: measured pieces (items) and price arithmetic (pricing).';
