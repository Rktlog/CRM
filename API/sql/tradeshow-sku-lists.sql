-- Trade shows: a list of SKUs on the stand, and a list of SKUs hidden from the Show range, for each show.
--
-- WHAT THIS DOES: adds TWO NEW TABLES. It does not change, move or delete anything that exists, so it needs no backup table and no row guard.
-- Safe to run twice. The old brand list (crm.ts_show_stand) is left alone and still works for any show that has no SKU list.
-- WHO RUNS IT: Sushan, in the Supabase SQL editor, on the SANDBOX first (if it has the trade show tables), then live.
--
--   crm.ts_show_stand_skus   the exact SKUs on display at a show. Those products get the "On the stand" label.
--   crm.ts_show_hidden_skus  SKUs a manager does not want shown at a show. They do not appear in that show's Show range,
--                            order search or assistant. (The all-shows list in crm.ts_hidden_products is separate and still applies.)
--
-- Radar works without these tables (the SKU lists stay switched off until they exist), so it is safe to deploy first.
-- Row level security is switched on with no policies, so nothing can read these tables through Supabase's public API. Radar's API reads them as the owner.

-- 1. PREVIEW (reads only): confirm the show table exists, and that these two tables do not exist yet.
select to_regclass('crm.ts_shows') as shows_table, to_regclass('crm.ts_show_stand_skus') as stand_skus_now, to_regclass('crm.ts_show_hidden_skus') as hidden_skus_now;

-- 2. THE TABLES
create table if not exists crm.ts_show_stand_skus (
  show_id uuid not null references crm.ts_shows (id) on delete cascade,
  sku     text not null,
  primary key (show_id, sku)
);
create table if not exists crm.ts_show_hidden_skus (
  show_id uuid not null references crm.ts_shows (id) on delete cascade,
  sku     text not null,
  primary key (show_id, sku)
);
alter table crm.ts_show_stand_skus  enable row level security;
alter table crm.ts_show_hidden_skus enable row level security;

-- 3. CHECK: both tables exist and start empty.
select (select count(*) from crm.ts_show_stand_skus) as stand_rows, (select count(*) from crm.ts_show_hidden_skus) as hidden_rows;

-- TO UNDO (only if nothing there is wanted): drop table crm.ts_show_hidden_skus; drop table crm.ts_show_stand_skus;
