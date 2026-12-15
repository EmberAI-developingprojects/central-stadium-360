-- Mixed payment at the rink Касс: part in cash, the rest by POS or QPay.
--
-- payment_method stays the non-cash part ('card' at the Касс is its POS,
-- or 'qpay'); cash_amount is what was taken in cash on top of it, so the
-- POS / QPay part is total - cash_amount. A plain sale keeps cash_amount 0,
-- including a cash-only sale (payment_method 'cash', the whole total).
-- QPay is billed for the remainder only.
alter table public.venue_orders
  add column if not exists cash_amount integer not null default 0;

alter table public.venue_orders drop constraint if exists venue_orders_cash_amount_check;
alter table public.venue_orders add constraint venue_orders_cash_amount_check
  check (
    cash_amount = 0
    or (cash_amount > 0 and cash_amount < total and payment_method in ('card', 'qpay') and channel = 'cashier')
  );
