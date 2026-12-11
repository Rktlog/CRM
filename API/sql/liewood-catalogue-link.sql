-- Liewood catalogue links: one or more web links per Liewood order, so the sales team can show customers the catalogue for products that are not in DEAR yet.
--
-- WHAT THIS DOES: adds ONE NEW EMPTY COLUMN (catalogue_links, a list of links) to crm.lw_orders. It does not change, move or delete any row. Safe to run twice.
-- WHO RUNS IT: Sushan, in the Supabase SQL editor (live).
-- Radar works without it: the Liewood pages show as before, and saving links says it is not set up yet. So it is safe to deploy first.

-- 1. PREVIEW (reads only): the column is not there yet (0 rows means it is not there yet).
select column_name from information_schema.columns where table_schema = 'crm' and table_name = 'lw_orders' and column_name = 'catalogue_links';

-- 2. THE COLUMN
alter table crm.lw_orders add column if not exists catalogue_links text[] check (catalogue_links is null or cardinality(catalogue_links) <= 10);

-- 3. CHECK: one row, with the column.
select column_name from information_schema.columns where table_schema = 'crm' and table_name = 'lw_orders' and column_name = 'catalogue_links';
