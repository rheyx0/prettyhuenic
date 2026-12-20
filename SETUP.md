# Pretty Huenic: redesign + admin page setup

This branch (`redesign-admin`) contains:

- `index.html`: the new booking flow. Home → Services → Design tiers → Before you Book → Details → Confirm & Pay → Done.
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
5. **Deploy** this branch to Netlify (merge to `main` or deploy the branch).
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
- **Slot blocking.** A slot is blocked as soon as a booking is *pending*. Rejecting or cancelling the booking frees it again.
- **Email.** The EmailJS template keeps working. Old Approve/Reject links in emails redirect to the admin page, which asks the client to log in. Optionally, change the template's links to `{{admin_url}}` and its subject to something like "New booking".
- **Fonts.** The Canva design uses commercial fonts (The Seasons, Citadel Script). The site substitutes Cormorant Garamond and Pinyon Script from Google Fonts. TAN Pearl is self-hosted from the old site.
