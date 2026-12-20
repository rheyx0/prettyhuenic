-- =====================================================================
-- Pretty Huenic: schedule + admin setup
--
-- Safe to run while the OLD website is still live: it only ADDS things.
-- Run 002_lockdown.sql only AFTER the new website is deployed.
-- =====================================================================

-- ---------- Admins ----------------------------------------------------
-- Only users listed here can use the admin page.
create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

drop policy if exists "admins can see themselves" on public.admins;
create policy "admins can see themselves" on public.admins
  for select to authenticated using (user_id = auth.uid());

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- Weekly hours (the default schedule) -----------------------
-- weekday: 0 = Sunday ... 6 = Saturday
create table if not exists public.weekly_slots (
  id         uuid primary key default gen_random_uuid(),
  weekday    smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time   time not null check (end_time > start_time),
  is_squeeze boolean not null default false,
  unique (weekday, start_time)
);

-- ---------- Custom days -----------------------------------------------
-- A date listed in custom_days ignores the weekly hours and uses only its
-- own rows in day_slots. A custom day with no day_slots is a closed day.
create table if not exists public.custom_days (
  day        date primary key,
  created_at timestamptz not null default now()
);

create table if not exists public.day_slots (
  id         uuid primary key default gen_random_uuid(),
  slot_date  date not null references public.custom_days(day) on delete cascade,
  start_time time not null,
  end_time   time not null check (end_time > start_time),
  is_squeeze boolean not null default false,
  unique (slot_date, start_time)
);

alter table public.weekly_slots enable row level security;
alter table public.custom_days  enable row level security;
alter table public.day_slots    enable row level security;

drop policy if exists "admin manages weekly_slots" on public.weekly_slots;
create policy "admin manages weekly_slots" on public.weekly_slots
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin manages custom_days" on public.custom_days;
create policy "admin manages custom_days" on public.custom_days
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "admin manages day_slots" on public.day_slots;
create policy "admin manages day_slots" on public.day_slots
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Starting weekly hours = the hours the old website used.
-- Your client can change these anytime in the admin page.
insert into public.weekly_slots (weekday, start_time, end_time) values
  (1, '16:00', '18:00'), (1, '19:00', '21:00'),
  (3, '10:00', '12:00'), (3, '13:00', '15:00'), (3, '16:00', '18:00'), (3, '19:00', '21:00'),
  (4, '13:00', '15:00'), (4, '16:00', '18:00'), (4, '19:00', '21:00'),
  (6, '13:00', '15:00'), (6, '16:00', '18:00'), (6, '19:00', '21:00')
on conflict (weekday, start_time) do nothing;

-- ---------- Bookings: new columns -------------------------------------
alter table public.bookings add column if not exists email        text;
alter table public.bookings add column if not exists down_payment integer;
alter table public.bookings add column if not exists slot_start   time;

-- Reads the start time out of labels like '4:00 PM' or '10:00 AM – 12:00 PM'.
create or replace function public.parse_slot_start(label text)
returns time
language plpgsql immutable set search_path = public, pg_catalog
as $$
declare m text;
begin
  m := substring(label from '(\d{1,2}:\d{2}\s*[AaPp]\.?[Mm]\.?)');
  if m is null then return null; end if;
  m := replace(replace(upper(m), '.', ''), ' ', '');
  return to_timestamp(m, 'HH12:MIAM')::time;
exception when others then
  return null;
end;
$$;

-- Old bookings only have booking_time text: fill slot_start from it.
update public.bookings
   set slot_start = public.parse_slot_start(booking_time::text)
 where slot_start is null;

-- Keep slot_start filled for any booking saved without it
-- (e.g. by the old website, until it is replaced).
create or replace function public.bookings_fill_slot_start()
returns trigger
language plpgsql set search_path = public, pg_catalog
as $$
begin
  if new.slot_start is null then
    new.slot_start := public.parse_slot_start(new.booking_time::text);
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_fill_slot_start on public.bookings;
create trigger bookings_fill_slot_start
  before insert or update on public.bookings
  for each row execute function public.bookings_fill_slot_start();

create index if not exists bookings_date_start_idx
  on public.bookings ((booking_date::date), slot_start);

-- ---------- Public: list open slots -----------------------------------
-- Customers call this. It returns times only, never other customers' data.
create or replace function public.get_available_slots(p_from date, p_to date)
returns table (
  slot_date  date,
  start_time time,
  end_time   time,
  is_squeeze boolean,
  taken      boolean
)
language sql stable security definer set search_path = public
as $$
  with now_ph as (
    select (now() at time zone 'Asia/Manila') as ts
  ),
  days as (
    select d::date as day
    from now_ph,
         generate_series(
           greatest(p_from, (now_ph.ts)::date),
           least(p_to, p_from + 62),
           interval '1 day'
         ) as d
  ),
  effective as (
    select ds.slot_date as day, ds.start_time, ds.end_time, ds.is_squeeze
    from days
    join public.day_slots ds on ds.slot_date = days.day
    union all
    select days.day, w.start_time, w.end_time, w.is_squeeze
    from days
    join public.weekly_slots w on w.weekday = extract(dow from days.day)
    where not exists (select 1 from public.custom_days c where c.day = days.day)
  )
  select e.day, e.start_time, e.end_time, e.is_squeeze,
         exists (
           select 1 from public.bookings b
           where b.status in ('pending', 'confirmed')
             and b.booking_date::date = e.day
             and b.slot_start = e.start_time
         ) as taken
  from effective e, now_ph
  where (e.day + e.start_time) > now_ph.ts
  order by e.day, e.start_time;
$$;

-- ---------- Public: create a booking ----------------------------------
-- Checks the slot is open and free before saving, so two customers can't
-- book the same slot. The down payment is set here, not by the browser.
create or replace function public.create_booking(
  p_date           date,
  p_start          time,
  p_first_name     text,
  p_last_name      text,
  p_instagram      text,
  p_email          text,
  p_service        text,
  p_additional     text,
  p_design         text,
  p_total_price    integer,
  p_payment_method text,
  p_receipt_url    text
)
returns table (booking_id uuid, down_payment integer, time_label text)
language plpgsql security definer set search_path = public
as $$
declare
  s       record;
  new_id  uuid;
  label   text;
  dp      integer;
begin
  if coalesce(trim(p_first_name), '') = '' or coalesce(trim(p_last_name), '') = '' then
    raise exception 'Please enter your first and last name.';
  end if;
  if coalesce(trim(p_service), '') = '' then
    raise exception 'Please choose a service.';
  end if;
  if coalesce(p_receipt_url, '') not like 'https://dipiotassuaozfqmfzpw.supabase.co/storage/%' then
    raise exception 'Please upload your proof of payment.';
  end if;

  -- One booking at a time per slot.
  perform pg_advisory_xact_lock(hashtext(p_date::text || ' ' || p_start::text));

  select * into s
  from public.get_available_slots(p_date, p_date) g
  where g.start_time = p_start;

  if not found then
    raise exception 'This time slot is no longer available. Please pick another time.';
  end if;
  if s.taken then
    raise exception 'Sorry, someone just booked this slot. Please pick another time.';
  end if;

  label := trim(to_char(s.start_time, 'FMHH12:MI AM')) || ' – ' || trim(to_char(s.end_time, 'FMHH12:MI AM'));
  dp := case when s.is_squeeze then 500 else 300 end;

  insert into public.bookings (
    first_name, last_name, instagram, email,
    booking_date, booking_time, slot_start,
    service, additional, design,
    total_price, down_payment, payment_method, receipt_url, status
  ) values (
    left(trim(p_first_name), 80), left(trim(p_last_name), 80),
    nullif(left(trim(coalesce(p_instagram, '')), 80), ''),
    nullif(left(trim(coalesce(p_email, '')), 120), ''),
    p_date, label, s.start_time,
    left(p_service, 120), nullif(left(coalesce(p_additional, ''), 120), ''),
    nullif(left(coalesce(p_design, ''), 120), ''),
    p_total_price, dp, left(coalesce(p_payment_method, ''), 40), p_receipt_url, 'pending'
  )
  returning id into new_id;

  return query select new_id, dp, label;
end;
$$;

revoke all on function public.get_available_slots(date, date) from public;
revoke all on function public.create_booking(date, time, text, text, text, text, text, text, text, integer, text, text) from public;
grant execute on function public.get_available_slots(date, date) to anon, authenticated;
grant execute on function public.create_booking(date, time, text, text, text, text, text, text, text, integer, text, text) to anon, authenticated;

-- ---------- Bookings: admin access ------------------------------------
-- Lets the admin page read and approve/reject bookings.
-- (The old public policies are removed later by 002_lockdown.sql.)
drop policy if exists "admin manages bookings" on public.bookings;
create policy "admin manages bookings" on public.bookings
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
