-- 003: squeeze-in requests
-- Customers can ask for a time outside the normal schedule. They pay the
-- squeeze-in down payment up front; the admin accepts it, reschedules it,
-- or declines it with a refund. Additive only: safe while the site is live.

alter table public.bookings
  add column if not exists request_type text not null default 'regular',
  add column if not exists rescheduled_from text,
  add column if not exists refund_status text;

do $$ begin
  alter table public.bookings
    add constraint bookings_request_type_check check (request_type in ('regular', 'squeeze'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.bookings
    add constraint bookings_refund_status_check check (refund_status in ('owed', 'refunded'));
exception when duplicate_object then null; end $$;

-- ---------- Public: request a squeeze-in -------------------------------
create or replace function public.create_squeeze_request(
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
language plpgsql security definer set search_path = public, pg_catalog
as $$
declare
  now_ph  timestamp := now() at time zone 'Asia/Manila';
  new_id  uuid;
  label   text;
  dp      constant integer := 500;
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
  if p_date is null or p_start is null then
    raise exception 'Please choose the date and time you would like.';
  end if;
  if (p_date + p_start) <= now_ph then
    raise exception 'Please choose a date and time in the future.';
  end if;
  if p_date > now_ph::date + 92 then
    raise exception 'Please choose a date within the next 3 months.';
  end if;

  perform pg_advisory_xact_lock(hashtext(p_date::text || ' ' || p_start::text));

  -- Only on days she works (any slots, booked or not). Closed days are refused.
  if not exists (select 1 from public.get_available_slots(p_date, p_date)) then
    raise exception 'Sorry, the studio is closed that day. Please pick another date.';
  end if;

  -- A time inside an open regular slot should just be booked as that slot.
  if exists (
    select 1 from public.get_available_slots(p_date, p_date) g
    where not g.taken and p_start >= g.start_time and p_start < g.end_time
  ) then
    raise exception 'That time is already open in the list of times. Please pick it there instead.';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.status in ('pending', 'confirmed')
      and b.booking_date::date = p_date
      and b.slot_start = p_start
  ) then
    raise exception 'That time is already taken. Please request a different time.';
  end if;

  label := trim(to_char(p_start, 'FMHH12:MI AM'));

  insert into public.bookings (
    first_name, last_name, instagram, email,
    booking_date, booking_time, slot_start,
    service, additional, design,
    total_price, down_payment, payment_method, receipt_url, status, request_type
  ) values (
    left(trim(p_first_name), 80), left(trim(p_last_name), 80),
    nullif(left(trim(coalesce(p_instagram, '')), 80), ''),
    nullif(left(trim(coalesce(p_email, '')), 120), ''),
    p_date, label, p_start,
    left(p_service, 120), nullif(left(coalesce(p_additional, ''), 120), ''),
    nullif(left(coalesce(p_design, ''), 120), ''),
    p_total_price, dp, left(coalesce(p_payment_method, ''), 40), p_receipt_url, 'pending', 'squeeze'
  )
  returning id into new_id;

  return query select new_id, dp, label;
end;
$$;

revoke all on function public.create_squeeze_request(date, time, text, text, text, text, text, text, text, integer, text, text) from public;
grant execute on function public.create_squeeze_request(date, time, text, text, text, text, text, text, text, integer, text, text) to anon, authenticated;
