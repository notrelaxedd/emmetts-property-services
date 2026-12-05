-- =============================================================================
-- 20261205000200 — /door: a rep books a real day and time, with door prices.
--   services.door_enabled  false hides the service from the reps' list on /door.
--   services.door_prices   the price a rep quotes at the door, by lawn size:
--                          { small, medium, large, xl }. A missing size = "Quote on site"
--                          (the owner prices that line afterwards).
--   door_settings          single row (id …0001): the hours a rep may book in, per weekday, and how
--                          far apart / how far ahead the start times are.
--   door_knocks            doors that did not end in a booking: "no answer" and "no sale".
-- Owner-only like every ops table; /door reads and writes with the service role.
-- =============================================================================

alter table public.services
  add column door_enabled boolean not null default true,
  add column door_prices  jsonb   not null default '{}'::jsonb,
  add constraint services_door_prices_obj check (jsonb_typeof(door_prices) = 'object');

comment on column public.services.door_enabled is 'false = hidden from the reps'' list on /door.';
comment on column public.services.door_prices is
  'Price quoted at the door by lawn size: { small, medium, large, xl }. Missing size = owner prices it.';

-- The prices already in use: mowing default (mow_settings.default_price) and the leaf cleanup door tiers
-- (canvass_settings.price_tiers.leaf_cleanup).
update public.services set door_prices = '{"small": 40, "medium": 40, "large": 40, "xl": 40}'::jsonb where slug = 'lawn-mowing';
update public.services set door_prices = '{"small": 30, "medium": 40, "large": 50}'::jsonb where slug = 'leaf-removal';

create table public.door_settings (
  id              uuid primary key default '00000000-0000-0000-0000-000000000001',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- { "0": { "start": "07:00", "end": "17:30" }, … } keyed by weekday (0 = Sunday). No key = closed that day.
  hours           jsonb not null default '{}'::jsonb,
  -- Minutes between the start times a rep can pick.
  slot_step       integer not null default 30,
  -- How many days ahead a rep can book.
  days_ahead      integer not null default 14,
  constraint door_settings_single   check (id = '00000000-0000-0000-0000-000000000001'),
  constraint door_settings_hours    check (jsonb_typeof(hours) = 'object'),
  constraint door_settings_step     check (slot_step between 15 and 240),
  constraint door_settings_ahead    check (days_ahead between 1 and 120)
);

-- Start with the owner hours on file: weekdays after school, weekends all day.
insert into public.door_settings (hours) values (
  '{
    "0": {"start": "07:00", "end": "17:30"},
    "1": {"start": "15:30", "end": "17:30"},
    "2": {"start": "15:30", "end": "17:30"},
    "3": {"start": "15:30", "end": "17:30"},
    "4": {"start": "15:30", "end": "17:30"},
    "5": {"start": "15:30", "end": "17:30"},
    "6": {"start": "07:00", "end": "17:30"}
  }'::jsonb
);

create table public.door_knocks (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  sales_rep_id  uuid references public.sales_reps (id) on delete set null,
  outcome       text not null,
  -- Whatever the rep had typed when they tapped the button; often empty for "no answer".
  address       text,
  -- The step of the flow they were on (1 = who, 2 = services, 3 = time).
  step          smallint not null default 1,
  constraint door_knocks_outcome check (outcome in ('no_answer', 'no_sale')),
  constraint door_knocks_step    check (step between 1 and 3)
);
create index door_knocks_rep_idx on public.door_knocks (sales_rep_id, created_at desc);

do $$
declare
  t text;
begin
  foreach t in array array['door_settings', 'door_knocks'] loop
    execute format(
      'create trigger set_updated_at before update on public.%I
         for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using ((select public.is_owner())) with check ((select public.is_owner()))', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end;
$$;

comment on table public.door_settings is
  'Single row (id …0001): the hours reps may book in on /door, per weekday, plus slot step and days ahead.';
comment on table public.door_knocks is
  'Doors on /door that did not end in a booking: no answer / no sale, by rep. Bookings are leads (source door).';
