-- Refunding a rink ticket at the Касс, by its number, on the day it was sold.
--
-- The ticket becomes 'void' (off the LED board, no reminder, its QR refused)
-- and its pair goes back on sale. The money is handed back by the staff on the
-- POS, in QPay or in cash; these columns record it, and the day's money leaves
-- it out. refund_cash is the cash part of a mixed payment's ticket.
alter table public.venue_tickets
  add column if not exists refunded_at   timestamptz,
  add column if not exists refunded_by   uuid references public.users(id) on delete set null,
  add column if not exists refund_amount integer not null default 0,
  add column if not exists refund_cash   integer not null default 0;

alter table public.venue_tickets drop constraint if exists venue_tickets_refund_check;
alter table public.venue_tickets add constraint venue_tickets_refund_check
  check (
    refund_cash >= 0 and refund_cash <= refund_amount
    and (refunded_at is not null or refund_amount = 0)
    and (refunded_at is null or status = 'void')
  );
