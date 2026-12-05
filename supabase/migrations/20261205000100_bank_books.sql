-- =============================================================================
-- 20261205000100 — Books: bank statements imported and crosschecked against the site.
--   bank_imports       one row per CSV file the owner uploads on /admin/books.
--   bank_transactions  one row per line on a statement. amount > 0 is money in, < 0 is money out.
--                      `fingerprint` (date | amount | description | nth identical line in the file)
--                      is unique, so importing the same statement twice adds nothing.
--                      status: 'new' (needs a look), 'matched' (checked against a record on the site),
--                      'set_aside' (crew pay, personal, a transfer… see set_aside_as).
--   bank_matches       what a bank line was checked against: a customer payment (kind 'payment',
--                      ref_id = quotes.id) or an expense (kind 'expense', ref_id = expenses.id).
--                      One deposit can cover several payments. A record matches one bank line at most.
-- No account numbers are stored: only the date, description and amount of each line.
-- Owner-only (RLS as in 0500), no anon privileges.
-- =============================================================================

create table public.bank_imports (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  filename     text not null default '',
  row_count    integer not null default 0,
  new_count    integer not null default 0,
  imported_by  text
);

create table public.bank_transactions (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  import_id     uuid references public.bank_imports (id) on delete cascade,
  date          date not null,
  description   text not null default '',
  amount        numeric(12,2) not null,
  fingerprint   text not null unique,
  status        text not null default 'new',
  set_aside_as  text,
  matched_by    text,
  matched_at    timestamptz,
  constraint bank_transactions_status check (status in ('new', 'matched', 'set_aside')),
  constraint bank_transactions_set_aside check (set_aside_as is null or set_aside_as in ('crew_pay', 'personal', 'transfer', 'other'))
);
create index bank_transactions_date_idx   on public.bank_transactions (date);
create index bank_transactions_status_idx on public.bank_transactions (status);
create index bank_transactions_import_idx on public.bank_transactions (import_id);

create table public.bank_matches (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  transaction_id  uuid not null references public.bank_transactions (id) on delete cascade,
  kind            text not null,
  ref_id          uuid not null,
  amount          numeric(12,2) not null,
  constraint bank_matches_kind check (kind in ('payment', 'expense')),
  constraint bank_matches_once unique (kind, ref_id)
);
create index bank_matches_transaction_idx on public.bank_matches (transaction_id);

do $$
declare
  t text;
begin
  foreach t in array array['bank_imports', 'bank_transactions', 'bank_matches'] loop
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
