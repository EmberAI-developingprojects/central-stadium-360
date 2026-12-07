-- Ice rink: a short number per ticket, counted from 1 each day (Ulaanbaatar).
-- It is printed big on the ticket and shown on the LED board in place of the
-- buyer's phone, so a skater finds themselves by a number they can remember.
-- A rink ticket is good only on the day it was bought, so a day's numbers
-- never meet the next day's.

alter table public.venue_tickets
  add column if not exists day_no integer check (day_no > 0);

-- One row per day; the last number handed out that day.
create table if not exists public.rink_day_counters (
  day  date primary key,
  last integer not null check (last >= 0)
);

alter table public.rink_day_counters enable row level security;
