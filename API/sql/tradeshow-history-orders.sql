-- Trade shows: keep the order list of every PAST show (the orders written in the team's trade show workbook).
--
-- WHAT THIS DOES: adds ONE NEW TABLE, crm.ts_history_orders. It does not change, move or delete anything that exists,
-- so it needs no backup table and no row guard. Safe to run twice.
-- WHO RUNS IT: Sushan, in the Supabase SQL editor, on the SANDBOX first (if it has the trade show tables), then live.
--
-- What goes in it: for each past show, one row per order: the order number (SQ36942), the date, the customer name as the sheet has it,
-- the state, New or Existing, the total ex freight, and the status. The products on each order are NOT stored here: Radar finds
-- them from the DEAR orders it already holds, by order number. That is how the top products, top customers and the list of
-- who to approach for the next show are worked out.
--
-- Radar works without this table (the past show page says "not set up yet" and the import skips the order list), so it is safe to deploy first.
-- Row level security is switched on with no policies, so nothing can read this table through Supabase's public API. Radar's API reads it as the owner.
-- It holds customer names. Do NOT give the Claude connector's read-only user access to it.

-- 1. PREVIEW (reads only): confirm the show table exists and this table does not exist yet.
select to_regclass('crm.ts_shows') as shows_table, to_regclass('crm.ts_history_orders') as history_orders_now;

-- 2. THE TABLE
create table if not exists crm.ts_history_orders (
  show_id    uuid not null references crm.ts_shows (id) on delete cascade,
  number     text not null,
  order_date date,
  customer   text,
  state      text,
  kind       text check (kind in ('new', 'existing')),
  total      numeric,
  status     text,
  paid       text,
  primary key (show_id, number)
);
create index if not exists ts_history_orders_number_idx on crm.ts_history_orders (number);
alter table crm.ts_history_orders enable row level security;

-- 3. CHECK (reads only): the table is there and empty.
select to_regclass('crm.ts_history_orders') as history_orders_now, (select count(*) from crm.ts_history_orders) as rows_now;
