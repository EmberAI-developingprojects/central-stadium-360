-- Rink package sold at the Касс: a sled for 1 hour and skating for 2.
--
-- Each half starts with its own scan of the ticket. The sled staff (role
-- 'sled') scan it when they hand out the sled (sled_ends_at) and when it comes
-- back (sled_returned_at); they see only sleds. The ticket stays 'valid' (off
-- the LED board, no reminder) until rink staff scan it, which starts the
-- skating time in duration_minutes. All columns are null on other tickets.
alter type public.user_role add value if not exists 'sled';

alter table public.venue_tickets
  add column if not exists sled_minutes integer check (sled_minutes > 0),
  add column if not exists sled_ends_at timestamptz,
  add column if not exists sled_started_by uuid references public.users(id) on delete set null,
  add column if not exists sled_returned_at timestamptz,
  add column if not exists sled_returned_by uuid references public.users(id) on delete set null;
