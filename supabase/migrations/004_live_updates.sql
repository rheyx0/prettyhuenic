-- 004: live updates for the admin page
-- A tiny "something changed" signal, sent over Supabase Realtime. It carries
-- no customer details, and only admins can receive it (RLS). When the admin
-- page hears it, it reloads the bookings through the admin's own login.

create table if not exists public.booking_changes (
  id         bigserial primary key,
  booking_id uuid,
  op         text not null,
  at         timestamptz not null default now()
);
create index if not exists booking_changes_at_idx on public.booking_changes (at);

alter table public.booking_changes enable row level security;
revoke all on public.booking_changes from anon, authenticated;
grant select on public.booking_changes to authenticated;

drop policy if exists "admins hear booking changes" on public.booking_changes;
create policy "admins hear booking changes" on public.booking_changes
  for select to authenticated using (public.is_admin());

create or replace function public.bookings_signal_change()
returns trigger
language plpgsql security definer set search_path = public, pg_catalog
as $$
begin
  insert into public.booking_changes (booking_id, op)
  values (coalesce(new.id, old.id), tg_op);
  -- Keep the table tiny: signals are only useful for a moment.
  delete from public.booking_changes where at < now() - interval '1 day';
  return null;
end;
$$;
revoke all on function public.bookings_signal_change() from public, anon, authenticated;

drop trigger if exists bookings_signal_change on public.bookings;
create trigger bookings_signal_change
  after insert or update or delete on public.bookings
  for each row execute function public.bookings_signal_change();

do $$ begin
  alter publication supabase_realtime add table public.booking_changes;
exception when duplicate_object then null; end $$;
