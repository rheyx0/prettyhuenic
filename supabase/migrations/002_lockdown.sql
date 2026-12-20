-- =====================================================================
-- Pretty Huenic: lock down the bookings table
--
-- Run this ONLY AFTER the new website is live. The old website reads and
-- writes the bookings table directly and stops working after this.
--
-- After this:
--   * customers can only see open/taken TIMES (via get_available_slots)
--     and save bookings (via create_booking) — never other customers' names
--   * only the admin can read, approve or reject bookings
-- =====================================================================

alter table public.bookings enable row level security;

do $$
declare p record;
begin
  for p in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'bookings'
      and policyname <> 'admin manages bookings'
  loop
    execute format('drop policy %I on public.bookings', p.policyname);
  end loop;
end $$;

drop policy if exists "admin manages bookings" on public.bookings;
create policy "admin manages bookings" on public.bookings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
