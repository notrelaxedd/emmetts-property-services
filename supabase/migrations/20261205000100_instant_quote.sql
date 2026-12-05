-- =============================================================================
-- 20261205000100 — Instant quote on the website (address → satellite → measured price → name + phone).
--   website_settings  single row. home_page picks what eodlawns.com shows ('default' = the regular
--                     home page, 'snow' = the snow page that also lives at /snow). instant_rates is
--                     the per-service pricing the instant quote uses: { "<service slug>": { enabled,
--                     basis, rate, min, per } }, merged over the code defaults (lib/instant-quote/pricing.ts),
--                     so an empty object means "use the defaults". Edited on /admin/website.
--   instant_quotes    one row per property measured on the site: the address, what was measured and
--                     the prices shown. name / phone / lead_id are filled when the visitor leaves
--                     their number; rows without them are people who looked at a price and left.
-- Owner-only like every ops table. Only the service role (the public quote actions) writes them.
-- =============================================================================

create table public.website_settings (
  id            uuid primary key default '00000000-0000-0000-0000-000000000001',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  home_page     text not null default 'default',
  instant_rates jsonb not null default '{}'::jsonb,
  constraint website_settings_home_page check (home_page in ('default', 'snow'))
);
insert into public.website_settings (id) values ('00000000-0000-0000-0000-000000000001');

create trigger set_updated_at before update on public.website_settings
  for each row execute function public.set_updated_at();
alter table public.website_settings enable row level security;
create policy owner_all on public.website_settings for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));
revoke all on public.website_settings from anon;

create table public.instant_quotes (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  address      text not null default '',
  lat          double precision not null,
  lng          double precision not null,
  lot_acres    numeric,
  -- { driveway_sqft, walkway_sqft, lawn_sqft, beds_sqft, roof_sqft, bush_count, confidence }; null = not measured.
  measurements jsonb,
  -- 'ai' = measured from the photo, 'none' = measuring was unavailable (no prices were shown).
  measured_by  text not null default 'ai',
  notes        text,
  services     text[] not null default '{}',
  -- [{ slug, name, price, per, basis_note }] exactly as shown to the visitor.
  lines        jsonb not null default '[]'::jsonb,
  name         text,
  phone        text,
  lead_id      uuid references public.leads (id) on delete set null,
  ip           text,
  constraint instant_quotes_measured_by check (measured_by in ('ai', 'none'))
);
create index instant_quotes_created_idx on public.instant_quotes (created_at desc);
-- Re-use a recent measurement of the same spot instead of paying to measure it again.
create index instant_quotes_spot_idx on public.instant_quotes (lat, lng, created_at desc);

create trigger set_updated_at before update on public.instant_quotes
  for each row execute function public.set_updated_at();
alter table public.instant_quotes enable row level security;
create policy owner_all on public.instant_quotes for all to authenticated
  using ((select public.is_owner())) with check ((select public.is_owner()));
revoke all on public.instant_quotes from anon;

comment on table public.website_settings is 'Single row: which home page is live, and the instant quote rates.';
comment on table public.instant_quotes is 'Every property measured by the website instant quote; name/phone/lead_id set once the visitor leaves a number.';
