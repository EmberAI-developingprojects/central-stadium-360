-- Ice rink cashier (Касс): staff sell rink tickets on the scanner web.
--
-- The cashier enters the phone, the skate size and how many hours, and takes
-- QPay (a QR), card (on the stadium's own terminal, not linked) or cash.
-- The skater's time starts as soon as the sale is paid, for kiosk and cashier
-- sales alike; staff end it with "Буцааж өгсөн" when the skates come back.

-- Cash is taken at the cashier only; the kiosk still sells by QPay or card.
alter table public.venue_orders drop constraint if exists venue_orders_payment_method_check;
alter table public.venue_orders add constraint venue_orders_payment_method_check
  check (payment_method in ('qpay', 'card', 'cash'));

-- Where the sale was made. Cashier sales never go to the kiosk printer.
alter table public.venue_orders
  add column if not exists channel text not null default 'kiosk',
  add column if not exists sold_by uuid references public.users(id) on delete set null;

alter table public.venue_orders drop constraint if exists venue_orders_channel_check;
alter table public.venue_orders add constraint venue_orders_channel_check
  check (channel in ('kiosk', 'cashier'));

-- A cashier sale can be 1, 2, 3… hours; the kiosk sells the rink's set time.
alter table public.venue_tickets
  add column if not exists duration_minutes integer check (duration_minutes > 0);

-- Overtime can now be paid by card as well.
alter table public.venue_tickets drop constraint if exists venue_tickets_overtime_paid_via_check;
alter table public.venue_tickets add constraint venue_tickets_overtime_paid_via_check
  check (overtime_paid_via in ('qpay', 'cash', 'card'));
