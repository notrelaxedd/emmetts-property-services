-- =============================================================================
-- 20261202000100 — Tables behind the agent tools endpoint (/api/mcp).
--   agent_drafts       quotes and customer messages an outside AI agent proposes. Nothing here is
--                      sent or scheduled: the owner reads each one and decides (pending_owner ->
--                      approved / rejected). The agent can only insert rows with status pending_owner.
--   agent_action_log   one row per tool call: which tool, a summary of the input (ids and counts
--                      only, never customer records), how many rows came back or which draft was
--                      saved. Also the counter for the endpoint's rate limit.
--   price_sheet        the owner's price sheet for the agent, one row per service. agent_can_quote
--                      says whether the agent may put a price on a quote draft for that service.
--                      Starts empty; the owner fills it in.
-- No existing table is changed. Owner-only like every ops table; only the service role writes these.
-- =============================================================================

create table public.agent_drafts (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  kind         text not null check (kind in ('quote', 'message')),
  -- set null, not cascade: a draft outlives a deleted lead or customer (payload keeps the details).
  lead_id      uuid references public.leads (id) on delete set null,
  customer_id  uuid references public.customers (id) on delete set null,
  payload      jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  status       text not null default 'pending_owner' check (status in ('pending_owner', 'approved', 'rejected')),
  decided_at   timestamptz
);
create index agent_drafts_status_idx on public.agent_drafts (status, created_at desc);
create index agent_drafts_lead_idx on public.agent_drafts (lead_id);
create index agent_drafts_customer_idx on public.agent_drafts (customer_id);

create table public.agent_action_log (
  id             uuid primary key default gen_random_uuid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  tool           text not null,
  input_summary  jsonb not null default '{}' check (jsonb_typeof(input_summary) = 'object'),
  row_count      integer,
  draft_id       uuid references public.agent_drafts (id) on delete set null,
  ok             boolean not null default true,
  error          text
);
create index agent_action_log_created_idx on public.agent_action_log (created_at desc);

create table public.price_sheet (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  service          text not null unique check (length(btrim(service)) > 0),
  priced_per       text,
  small_price      numeric(10,2) check (small_price >= 0),
  medium_price     numeric(10,2) check (medium_price >= 0),
  large_price      numeric(10,2) check (large_price >= 0),
  minimum_charge   numeric(10,2) check (minimum_charge >= 0),
  addon_price      numeric(10,2) check (addon_price >= 0),
  agent_can_quote  text not null default 'ask_first' check (agent_can_quote in ('yes', 'ask_first', 'no')),
  notes            text
);

do $$
declare t text;
begin
  foreach t in array array['agent_drafts', 'agent_action_log', 'price_sheet'] loop
    execute format('create trigger set_updated_at before update on public.%I
                      for each row execute function public.set_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy owner_all on public.%I for all to authenticated
                      using ((select public.is_owner())) with check ((select public.is_owner()))', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;

comment on table public.agent_drafts is
  'Quote and message drafts from the outside agent (/api/mcp). Never sent by the system; the owner decides.';
comment on table public.agent_action_log is
  'One row per /api/mcp tool call: tool, input summary (ids and counts only), row count or draft id.';
comment on table public.price_sheet is
  'Owner price sheet the agent reads. agent_can_quote: yes = may price it, ask_first = leave the price to the owner unless told, no = never price it.';
