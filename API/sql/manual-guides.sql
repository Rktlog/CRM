-- Manual: how-to guides (PDFs) for the sales team, on the Manual page (Tools & Administration) and in the Manual box on the Trade Shows page.
--
-- WHAT THIS DOES: adds ONE NEW EMPTY TABLE. It does not change, move or delete anything that exists. Safe to run twice.
-- WHO RUNS IT: Sushan, in the Supabase SQL editor, on the SANDBOX first, then live.
--
--   crm.manual_guides   one row per guide: the section it belongs to, a title, a one-line summary and the PDF itself (up to 15 MB, kept in the row).
--
-- Radar works without this table: the Manual page says it needs set-up, and nothing else is affected. So it is safe to deploy first.
-- Row level security is switched on with no policies, so nothing can read it through Supabase's public API. Radar's API reads it as the owner.
-- Guides are not secret from the sales team, but they are only shown to people signed in to Radar.

-- 1. PREVIEW (reads only): does the table exist yet?
select to_regclass('crm.manual_guides') as table_before;

-- 2. THE TABLE
create table if not exists crm.manual_guides (
  id         uuid primary key default gen_random_uuid(),
  section    text not null check (section in ('sales', 'orders', 'products', 'insights', 'tools', 'tradeshows')),
  title      text not null check (btrim(title) <> '' and char_length(title) <= 120),
  summary    text check (summary is null or char_length(summary) <= 300),
  sort       int not null default 100,
  file_name  text not null,
  pdf        bytea not null check (octet_length(pdf) between 5 and 15728640),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists manual_guides_section_idx on crm.manual_guides (section, sort, title);
alter table crm.manual_guides enable row level security;

-- 3. CHECK: the table exists and starts empty (0 rows).
select count(*) as guide_rows from crm.manual_guides;

-- TO UNDO (only if nothing there is wanted): drop table crm.manual_guides;
