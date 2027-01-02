# Pretty Huenic: redesign + admin page setup

This branch (`redesign-admin`) contains:

- `index.html`: the new booking flow (always shown in the Canva desktop layout; phones see it zoomed out, no separate phone layout). Home → Before you Book → Services → Add-on Service (Removal or Foreign Removal, one only, can skip) → Design tiers (can skip) → Details → Confirm & Pay → Done. A customer can skip services and book add-ons only.
- `admin.html`: the client's admin page. It has three tabs: bookings (approve/reject), a schedule calendar, and weekly hours.
- `supabase/migrations/001_schedule_and_admin.sql`: the new tables and functions. It only adds things, so it's safe to run while the old site is still live.
- `supabase/migrations/002_lockdown.sql`: removes public access to the `bookings` table. Run it **only after** the new site is live.

## Go-live order

1. **Run `001_schedule_and_admin.sql`** in Supabase (SQL Editor, or via the connector).
2. **Create the client's login** in Supabase → Authentication → Users → *Add user*, with her email and a password. Tick "Auto confirm".
3. **Make her an admin**:
   ```sql
   insert into public.admins (user_id)
   select id from auth.users where email = 'HER_EMAIL_HERE';
   ```
4. **Disable sign-ups**: Authentication → Sign In / Providers → turn off "Allow new users to sign up". Only accounts you create can then log in.
5. **Deploy**: the site is hosted on Vercel (prettyhuenic.vercel.app) and deploys automatically on every push to `main`.
6. **Test one booking end to end**, then approve it from `/admin.html`.
7. **Run `002_lockdown.sql`.** After this, booking data can only be read through the admin login.

## Notes

- **Hours.** The old hard-coded times were seeded as 2-hour slots in *Weekly hours*:
  - Mon 4–6 PM and 7–9 PM
  - Wed 10–12, 1–3, 4–6 and 7–9
  - Thu 1–3, 4–6 and 7–9
  - Sat 1–3, 4–6 and 7–9

  The client should review these. Days she changes in the *Schedule* tab override the weekly hours for that date only.
- **Squeeze-in** slots require a ₱500 down payment; regular slots require ₱300.
- **Prices** follow the Canva design and live in `assets/js/config.js`:
  - Services: Russian Manicure ₱550, Soft Gel Extensions ₱900, Hard Gel Overlay / Reconstruction ₱900–₱1,100, Hard Gel Extensions using Dual Form ₱1,100, Hard Gel Fill In ₱800, Removal + Russian Manicure ₱750, Foreign Removal + Russian Manicure ₱850.
  - Add-ons: Removal ₱200, Foreign Removal ₱300.
  - Design tiers: Classic ₱399, Advance ₱499, Intricate ₱599, Full/Max ₱699–₱799.
  - When a range is involved, the booking total shows a range and the highest amount is saved.
- **Slot blocking.** A slot is blocked as soon as a booking is *pending*. Rejecting or cancelling the booking frees it again.
- **Email.** The EmailJS template keeps working. Old Approve/Reject links in emails redirect to the admin page, which asks the client to log in. Optionally, change the template's links to `{{admin_url}}` and its subject to something like "New booking".
- **Fonts.** The headings ("What is Russian Manicure?", "Services", "Before you Book", "Welcome!", etc.) are images rendered straight from the Canva design. They use the exact Canva fonts, which are paid fonts that can't be hosted as web fonts. To change a heading's wording, re-export it from Canva. Body text uses Glacial Indifference (a free font, also from the design). "Pretty Huenic" uses TAN Pearl, which is self-hosted.
- **Notifications.** Only the client gets an email for a new booking; customers don't get one.

## Squeeze-in requests

If none of the open times work, a customer can tap **Request a squeeze-in** on the date & time step, pick any date and time, and pay the ₱500 down payment.

- The request shows on the admin page with a purple **Squeeze-in request** tag.
- **Accept** confirms it at the time they asked for.
- **Decline** asks what to do instead:
  - **Reschedule**: pick a new date and time; the booking is confirmed at the new time (the card keeps the time they first asked for).
  - **Refund**: the request is declined and marked "₱500 to refund". After sending the money, tap **Mark as refunded**.
- A customer can't request a time inside a slot that's still open; they're told to book that slot instead.
- Database: `supabase/migrations/003_squeeze_requests.sql` (applied).

## Rejecting, cancelling and rescheduling (all bookings)

- Pending booking: **Approve** (or **Accept** for squeeze-ins), or **Reject** / **Decline**.
- Confirmed booking: **Cancel or reschedule**.
- Rejecting or cancelling asks what to do:
  - **Reschedule**: move it to a new date and time; it stays confirmed and the down payment carries over. The card shows when it was first booked.
  - **Refund**: the time opens up and the card says "to refund". After sending the money, tap **Mark as refunded**.
  - **No refund**: the time opens up and the down payment is kept (e.g. payment never arrived, or the customer cancelled; the policy says it's non-refundable).

## Live updates

The admin page refreshes by itself when a booking comes in or changes (a green dot next to "Admin" means it's connected). It waits if she's in the middle of something (a pop-up, a Reject panel, or typing). Database: `supabase/migrations/004_live_updates.sql` (applied): a `booking_changes` signal table with no customer details that only admins can receive.

