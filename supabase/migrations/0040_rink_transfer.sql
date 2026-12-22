-- Bank transfer ("Дансаар") at the rink Касс: the customer pays into the
-- stadium's account and the staff confirm it arrived. Not part of a mixed
-- payment (0038's cash_amount check still allows only card and qpay).
alter table public.venue_orders drop constraint if exists venue_orders_payment_method_check;
alter table public.venue_orders add constraint venue_orders_payment_method_check
  check (payment_method in ('qpay', 'card', 'cash', 'transfer'));

-- Only the Касс takes it, never the kiosk.
alter table public.venue_orders drop constraint if exists venue_orders_transfer_channel_check;
alter table public.venue_orders add constraint venue_orders_transfer_channel_check
  check (payment_method <> 'transfer' or channel = 'cashier');
