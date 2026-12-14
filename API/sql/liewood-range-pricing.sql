-- Liewood range, step 2: the pricing columns of the Master File (a typed-over distributor price, and the three settings the sums use).
--
-- WHAT THIS DOES: adds ONE NEW COLUMN to crm.lw_range and ONE NEW TABLE. It does not change, move or delete any row that exists. Safe to run twice.
-- WHO RUNS IT: Sushan, in the Supabase SQL editor, on the SANDBOX first, then live. Run liewood-range.sql first if crm.lw_range is not there yet.
--
--   crm.lw_range.distributor_eur   the distributor price in EUR, only where a manager typed one in. Blank means the usual W/S EUR x 0.75.
--   crm.lw_settings                one row: EUR/AUD, the freight factor and wholesale/RRP (the Master File's cells D1, D3 and D2).
--
-- Both hold costs: managers only. Do NOT grant them to the read-only database user that the Claude connector uses. Row level security is
-- switched on with no policies, so nothing can read them through Supabase's public API. Radar's API reads them as the owner.
-- Radar works before this is run (the range shows, the prices use the default settings, and typing a distributor price says this needs running).

-- 1. PREVIEW (reads only): the range table is there, and whether this has been run before.
select to_regclass('crm.lw_range') as range_table,
  exists (select 1 from information_schema.columns where table_schema = 'crm' and table_name = 'lw_range' and column_name = 'distributor_eur') as distributor_column_before,
  to_regclass('crm.lw_settings') as settings_before,
  (select count(*) from crm.lw_range) as range_rows_before;

-- 2. THE CHANGE
alter table crm.lw_range add column if not exists distributor_eur numeric(12, 2) check (distributor_eur is null or distributor_eur >= 0);

create table if not exists crm.lw_settings (
  id          boolean primary key default true check (id),            -- only ever one row
  eur_aud     numeric(8, 4) not null default 1.79 check (eur_aud > 0 and eur_aud < 10),
  freight     numeric(6, 4) not null default 0.10 check (freight >= 0 and freight < 1),
  ws_rrp      numeric(6, 4) not null default 0.55 check (ws_rrp > 0 and ws_rrp < 1),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
alter table crm.lw_settings enable row level security;
insert into crm.lw_settings (id) values (true) on conflict (id) do nothing;

-- 3. AFTER (reads only): the column is there and empty, the settings row holds the Master File's numbers, and the range has the same number of rows.
select count(*) as range_rows_after, count(distributor_eur) as typed_distributor_prices from crm.lw_range;
select eur_aud, freight, ws_rrp from crm.lw_settings;
