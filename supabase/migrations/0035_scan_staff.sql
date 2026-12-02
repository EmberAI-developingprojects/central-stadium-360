-- Who scanned a gate ticket in. Rink tickets already record their staff
-- (started_by, ended_by, overtime_settled_by).
alter table public.venue_tickets
  add column if not exists used_by uuid references public.users(id) on delete set null;
