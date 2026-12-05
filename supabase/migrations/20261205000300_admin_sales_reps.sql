-- =============================================================================
-- 20261205000300 — Admins are sales reps too.
--   sales_reps.profile_id  the admin (owner profile) this rep is. Null for door-only reps the owner
--                          typed in by hand. One rep per admin.
--   Every active admin gets a rep row, now and whenever an admin is added, so they can pick their
--   name on /door and their bookings are credited like anyone's. Their commission starts at 0%
--   (change it under Employees → Sales reps). The rep's name is copied once and then edited there.
--   Removing the rep there hides them from /door; this never brings a removed rep back.
-- =============================================================================

alter table public.sales_reps
  add column profile_id uuid unique references public.profiles (id) on delete set null;

insert into public.sales_reps (name, phone, commission_rate, profile_id)
select left(trim(p.name), 60), p.phone, 0, p.id
from public.profiles p
where p.role = 'owner' and p.removed_at is null and length(trim(p.name)) > 0
on conflict (profile_id) do nothing;

create function public.ensure_admin_sales_rep() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'owner' and new.removed_at is null and length(trim(new.name)) > 0 then
    insert into public.sales_reps (name, phone, commission_rate, profile_id)
    values (left(trim(new.name), 60), new.phone, 0, new.id)
    on conflict (profile_id) do nothing;
  end if;
  return new;
end $$;

revoke all on function public.ensure_admin_sales_rep() from public, anon, authenticated;

create trigger ensure_admin_sales_rep
  after insert or update of role, removed_at on public.profiles
  for each row execute function public.ensure_admin_sales_rep();
