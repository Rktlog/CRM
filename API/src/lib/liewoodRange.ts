// The Liewood range (Products, Liewood, Range): one row per Liewood SKU, kept in crm.lw_range.
// - Started by importing the Product Range List tab of the Liewood Master File once.
// - Each season, Liewood's Product Data file and the Forecast Pricing File are added (crm.lw_catalogue). When a sales order is uploaded,
//   its SKUs are filled into the range from them (the rules are in liewoodRangeCore.ts). Adding a season file after the order does the same.
// - Shown with what DEAR has (RRP, stock) and how many of each SKU are on the uploaded sales orders.
// Liewood's EUR prices are costs: only managers see them. Nothing here writes to DEAR.
import * as XLSX from 'xlsx';
import { prisma } from './prisma';
import { LiewoodError } from './liewoodCore';
import { retailPrice } from './pricing';
import { parseRangeList, parseSeasonFile, priceCheck, RANGE_STATUSES, type PriceCheck } from './liewoodRangeCore';

export const MAX_RANGE_FILE = 25 * 1024 * 1024;
const NOT_SET_UP = 'The Liewood range is not set up in the database yet. Ask whoever looks after Radar to run liewood-range.sql.';
const missing = (e: any) => e?.code === '42P01' || (/lw_(range|catalogue)/.test(String(e?.message ?? e)) && /does not exist|relation/i.test(String(e?.message ?? e)));
async function guard<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { if (missing(e)) throw new LiewoodError(NOT_SET_UP, 503); throw e; } }
const dec = (v: number | null) => (v === null ? null : String(v));
const NEEDS_PRICING_SQL = 'This needs a small database change first. Ask whoever looks after Radar to run liewood-range-pricing.sql.';
/** What is set up in the database besides the range itself: the Liewood order tables, and the pricing column and settings (liewood-range-pricing.sql). One round trip. */
type Extras = { orders: boolean; distributor: boolean; settings: boolean };
async function extras(): Promise<Extras> {
  const [x] = await prisma.$queryRaw<{ o: boolean; d: boolean; s: boolean }[]>`select to_regclass('crm.lw_order_lines') is not null as o,
    exists (select 1 from information_schema.columns where table_schema = 'crm' and table_name = 'lw_range' and column_name = 'distributor_eur') as d,
    to_regclass('crm.lw_settings') is not null as s`;
  return { orders: !!x?.o, distributor: !!x?.d, settings: !!x?.s };
}
/** The Master File's three settings (cells D1, D3, D2), used for the AUD prices and the margin. These are the defaults until a manager changes them. */
export type RangeSettings = { eurAud: number; freight: number; wsRrp: number };
export const DEFAULT_SETTINGS: RangeSettings = { eurAud: 1.79, freight: 0.1, wsRrp: 0.55 };

// ---------- reading a file: Excel (every tab, or only the ones asked for) or a CSV of one tab ----------
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** A date cell as the sheets write it: "January 2026" for the first of a month, otherwise 2026-01-15. */
const dateText = (d: Date) => { const x = new Date(d.getTime() + 12 * 3600_000); return x.getUTCDate() === 1 ? `${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}` : x.toISOString().slice(0, 10); };
/** A CSV file (as Google Sheets downloads one tab): commas, double quotes around a cell that has commas, quotes or line breaks in it. */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, i = 0;
  if (s.charCodeAt(0) === 0xfeff) i = 1;   // a byte order mark at the start
  for (; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; continue; }
    if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function readSheets(buf: Buffer, want?: (name: string) => boolean): { name: string; rows: unknown[][] }[] {
  if (!buf.length) throw new LiewoodError('That file is empty.');
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') throw new LiewoodError('That is a PDF. Add the Excel file (or a CSV of the tab).');
  const zip = buf.subarray(0, 2).toString('latin1') === 'PK';
  if (!zip) {   // not an Excel file: read as a CSV of one tab. (SheetJS's own CSV reader splits some long rows, so this one is used.)
    const text = buf.toString('utf8');
    if (text.includes('\u0000')) throw new LiewoodError('That file could not be opened. Use the Excel file (.xlsx), or a CSV of the tab (File, Download, CSV in Google Sheets).');
    return [{ name: 'CSV', rows: parseCsv(text).slice(0, 20000) }];
  }
  let wb: XLSX.WorkBook;
  try {
    if (want) {
      const names = XLSX.read(buf, { type: 'buffer', bookSheets: true }).SheetNames;
      const pick = names.filter(want);
      if (!pick.length && names.length !== 1) throw new LiewoodError(`That Excel file has no tab Radar is looking for. Its tabs are: ${names.slice(0, 12).join(', ')}${names.length > 12 ? '…' : ''}.`);
      wb = XLSX.read(buf, { type: 'buffer', cellDates: true, sheets: pick.length ? pick : names });
    } else wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  } catch (e) { if (e instanceof LiewoodError) throw e; throw new LiewoodError('That file could not be opened. Use the Excel file, or a CSV of the tab (File, Download, CSV in Google Sheets).'); }
  return wb.SheetNames.filter(n => wb.Sheets[n]).map(name => ({ name, rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, raw: true, defval: null }).slice(0, 20000)
    .map(r => (Array.isArray(r) ? r.map(c => (c instanceof Date ? dateText(c) : c)) : r)) }));
}

/** The fill colour of each cell of the Product Range List tab (for the status colour key), counted the way the rows are. Only an Excel file has colours: a CSV gives none. */
export function rangeFills(buf: Buffer): ((row: number, col: number) => string | null) | undefined {
  if (buf.subarray(0, 2).toString('latin1') !== 'PK') return undefined;
  try {
    const names = XLSX.read(buf, { type: 'buffer', bookSheets: true }).SheetNames;
    const name = names.find(x => /product range list/i.test(x)) ?? (names.length === 1 ? names[0] : undefined);
    if (!name) return undefined;
    const ws = XLSX.read(buf, { type: 'buffer', cellStyles: true, sheets: [name] }).Sheets[name];
    if (!ws?.['!ref']) return undefined;
    const start = XLSX.utils.decode_range(ws['!ref']).s;
    return (row, col) => {
      const c = ws[XLSX.utils.encode_cell({ r: start.r + row, c: start.c + col })] as { s?: { patternType?: string; fgColor?: { rgb?: string } } } | undefined;
      return c?.s?.patternType && c.s.patternType !== 'none' ? (c.s.fgColor?.rgb ?? null) : null;
    };
  } catch { return undefined; }
}

// ---------- the Product Range List import ----------
export type RangeImport = { rows: number; added: number; updated: number; noSku: number; duplicates: string[]; problems: string[] };
/**
 * Imports the Product Range List tab. Each SKU in the file is added, or replaced with what the file has. SKUs not in the file are left as they are.
 * The status comes from the colour of the SKU cell (the Master File's colour key), so it needs the Excel file. With onlyStatus, only the status and a
 * typed-over distributor price are taken, for SKUs already in the range: nothing else a manager typed in Radar changes.
 */
export async function importRangeList(repId: string, buf: Buffer, onlyStatus = false): Promise<RangeImport> {
  const sheets = readSheets(buf, n => /product range list/i.test(n)), fills = rangeFills(buf);
  if (onlyStatus && !fills) throw new LiewoodError('The statuses are the colours of the SKU cells, and a CSV has no colours. Download the Master File as Excel (File, Download, Microsoft Excel) and add that.');
  const list = parseRangeList(sheets[0]!.rows, fills), R = list.rows;
  return guard(async () => {
    const x = await extras();
    if (onlyStatus) {
      const changed = await prisma.$queryRaw<{ sku: string }[]>`
        update crm.lw_range r set status = t.status, updated_at = now(), updated_by = ${repId}::uuid
        from unnest(${R.map(y => y.sku)}::text[], ${R.map(y => y.status)}::text[]) as t(sku, status)
        where r.sku = t.sku returning r.sku`;
      if (x.distributor) await setDistributor(R);
      return { rows: R.length, added: 0, updated: changed.length, noSku: list.noSku, duplicates: list.duplicates.slice(0, 20), problems: list.problems };
    }
    const r = await prisma.$queryRaw<{ added: boolean }[]>`
      insert into crm.lw_range as r (sku, ean, name, colour, season, essential, subbrand, category, sub_category, product_type, order_increment, drop_eur, drop_aus, ranged, status, wsp_eur, proposed_rrp, source, updated_by)
      select t.*, 'master', ${repId}::uuid from unnest(${R.map(x => x.sku)}::text[], ${R.map(x => x.ean)}::text[], ${R.map(x => x.name)}::text[], ${R.map(x => x.colour)}::text[], ${R.map(x => x.season)}::text[],
        ${R.map(x => x.essential)}::text[], ${R.map(x => x.subbrand)}::text[], ${R.map(x => x.category)}::text[], ${R.map(x => x.subCategory)}::text[], ${R.map(x => x.productType)}::text[],
        ${R.map(x => x.orderIncrement)}::int[], ${R.map(x => x.dropEur)}::text[], ${R.map(x => x.dropAus)}::text[], ${R.map(x => x.ranged)}::text[], ${R.map(x => x.status)}::text[],
        ${R.map(x => dec(x.wspEur))}::text[]::numeric[], ${R.map(x => dec(x.proposedRrp))}::text[]::numeric[])
        as t(sku, ean, name, colour, season, essential, subbrand, category, sub_category, product_type, order_increment, drop_eur, drop_aus, ranged, status, wsp_eur, proposed_rrp)
      on conflict (sku) do update set ean = excluded.ean, name = excluded.name, colour = excluded.colour, season = excluded.season, essential = excluded.essential, subbrand = excluded.subbrand,
        category = excluded.category, sub_category = excluded.sub_category, product_type = excluded.product_type, order_increment = excluded.order_increment, drop_eur = excluded.drop_eur,
        drop_aus = excluded.drop_aus, ranged = excluded.ranged, status = excluded.status, wsp_eur = excluded.wsp_eur, proposed_rrp = excluded.proposed_rrp, source = 'master',
        updated_at = now(), updated_by = excluded.updated_by
      returning (xmax = 0) as added`;
    if (x.distributor) await setDistributor(R);
    const added = r.filter(y => y.added).length;
    return { rows: R.length, added, updated: R.length - added, noSku: list.noSku, duplicates: list.duplicates.slice(0, 20), problems: list.problems };
  });
}

/** Puts the file's typed-over distributor prices in (and clears them where the file has the usual W/S EUR x 0.75). */
async function setDistributor(R: { sku: string; distributorEur: number | null }[]) {
  await prisma.$queryRaw`update crm.lw_range r set distributor_eur = t.d from unnest(${R.map(y => y.sku)}::text[], ${R.map(y => dec(y.distributorEur))}::text[]::numeric[]) as t(sku, d)
    where r.sku = t.sku and r.distributor_eur is distinct from t.d`;
}

// ---------- a season file ----------
export type FeedResult = { added: number; updated: number };
/**
 * Fills SKUs into the range from the season files (crm.lw_catalogue). A SKU new to the range gets a row; one already there is brought up to date:
 *   from the files, when they have it:  EAN, EUR price (STOCK, else PRE), order increment (Forecast Form), drop delivery (Product Data, column M),
 *                                       category, sub-category and product type (Forecast Form)
 *   only when the range has nothing:    name, colour, season, Essential, proposed RRP (the Forecast Form's RRP inc GST)
 *   never:                              drop delivery to Australia (column O), ranged, status, notes. Those are typed in.
 */
export async function feedRange(skus: string[]): Promise<FeedResult> {
  const list = [...new Set(skus.map(s => s.trim().toUpperCase()).filter(Boolean))];
  if (!list.length) return { added: 0, updated: 0 };
  const [r] = await prisma.$queryRaw<{ added: number; updated: number }[]>`
    with src as (
      select c.sku, c.ean, coalesce(c.f_style_name, c.style_name) as name, coalesce(c.f_colour, c.colour) as colour, c.season_code as season,
        case when c.essentials ~* '^(true|yes|essentials?)$' then 'YES' when c.essentials ~* '^(false|no)$' then 'NO' else c.essentials end as essential,
        c.f_category, c.f_sub_category, c.f_product_type, c.lw_category, c.lw_sub_category, c.lw_product_type, c.f_increment, c.sales_multiple, c.drop_delivery,
        case when c.wsp_eur_stock > 0 then c.wsp_eur_stock when c.wsp_eur_pre > 0 then c.wsp_eur_pre end as wsp, c.rrp_aud
      from crm.lw_catalogue c where c.sku = any(${list}::text[])
    ), upd as (
      update crm.lw_range r set ean = coalesce(s.ean, r.ean), name = coalesce(r.name, s.name), colour = coalesce(r.colour, s.colour), season = coalesce(r.season, s.season),
        essential = coalesce(r.essential, s.essential), category = coalesce(s.f_category, r.category, s.lw_category), sub_category = coalesce(s.f_sub_category, r.sub_category, s.lw_sub_category),
        product_type = coalesce(s.f_product_type, r.product_type, s.lw_product_type), order_increment = coalesce(s.f_increment, r.order_increment, s.sales_multiple),
        drop_eur = coalesce(s.drop_delivery, r.drop_eur), wsp_eur = coalesce(s.wsp, r.wsp_eur), proposed_rrp = coalesce(r.proposed_rrp, s.rrp_aud), updated_at = now()
      from src s where r.sku = s.sku returning r.sku
    ), ins as (
      insert into crm.lw_range (sku, ean, name, colour, season, essential, category, sub_category, product_type, order_increment, drop_eur, wsp_eur, proposed_rrp, source)
      select s.sku, s.ean, s.name, s.colour, s.season, s.essential, coalesce(s.f_category, s.lw_category), coalesce(s.f_sub_category, s.lw_sub_category), coalesce(s.f_product_type, s.lw_product_type),
        coalesce(s.f_increment, s.sales_multiple), s.drop_delivery, s.wsp, s.rrp_aud, 'season files'
      from src s where s.sku not in (select sku from upd)
      on conflict (sku) do nothing returning sku
    )
    select (select count(*) from ins)::int as added, (select count(*) from upd)::int as updated`;
  return r ?? { added: 0, updated: 0 };
}
/** After a sales order is saved: fills its SKUs in. Never stops the upload: if the range is not set up yet, it says nothing. */
export async function feedAfterOrder(skus: string[]): Promise<FeedResult | null> {
  try { return await feedRange(skus); } catch (e) { if (!missing(e)) console.error('liewood range feed failed', String((e as Error)?.message ?? e).slice(0, 200)); return null; }
}

export type SeasonImport = { kind: 'product_data' | 'forecast'; file: string; tabs: string[]; skus: number; onOrders: number; fed: FeedResult; problems: string[] };
/** Keeps what one season file says about each SKU (only that file's columns change), then fills in the SKUs already on uploaded sales orders. */
export async function importSeasonFile(buf: Buffer, fileName: string): Promise<SeasonImport> {
  const f = parseSeasonFile(readSheets(buf)), file = fileName.slice(0, 200) || (f.kind === 'forecast' ? 'Forecast Pricing File' : 'Product Data file');
  return guard(async () => {
    if (f.kind === 'product_data') {
      const P = f.rows;
      await prisma.$queryRaw`
        insert into crm.lw_catalogue as c (sku, ean, style_no, style_name, colour_code, colour, size, season_code, essentials, development, drop_delivery, sales_multiple, wsp_eur_stock, wsp_eur_pre, rrp_eur, brand, lw_category, lw_sub_category, lw_product_type, product_file, product_at)
        select t.*, ${file}, now() from unnest(${P.map(x => x.sku)}::text[], ${P.map(x => x.ean)}::text[], ${P.map(x => x.styleNo)}::text[], ${P.map(x => x.styleName)}::text[], ${P.map(x => x.colourCode)}::text[],
          ${P.map(x => x.colour)}::text[], ${P.map(x => x.size)}::text[], ${P.map(x => x.seasonCode)}::text[], ${P.map(x => x.essentials)}::text[], ${P.map(x => x.development)}::text[], ${P.map(x => x.dropDelivery)}::text[],
          ${P.map(x => x.salesMultiple)}::int[], ${P.map(x => dec(x.wspEurStock))}::text[]::numeric[], ${P.map(x => dec(x.wspEurPre))}::text[]::numeric[], ${P.map(x => dec(x.rrpEur))}::text[]::numeric[], ${P.map(x => x.brand)}::text[],
          ${P.map(x => x.category)}::text[], ${P.map(x => x.subCategory)}::text[], ${P.map(x => x.productType)}::text[])
          as t(sku, ean, style_no, style_name, colour_code, colour, size, season_code, essentials, development, drop_delivery, sales_multiple, wsp_eur_stock, wsp_eur_pre, rrp_eur, brand, lw_category, lw_sub_category, lw_product_type)
        on conflict (sku) do update set ean = coalesce(excluded.ean, c.ean), style_no = excluded.style_no, style_name = excluded.style_name, colour_code = excluded.colour_code, colour = excluded.colour,
          size = excluded.size, season_code = excluded.season_code, essentials = excluded.essentials, development = excluded.development, drop_delivery = excluded.drop_delivery,
          sales_multiple = excluded.sales_multiple, wsp_eur_stock = excluded.wsp_eur_stock, wsp_eur_pre = excluded.wsp_eur_pre, rrp_eur = excluded.rrp_eur, brand = excluded.brand,
          lw_category = excluded.lw_category, lw_sub_category = excluded.lw_sub_category, lw_product_type = excluded.lw_product_type, product_file = excluded.product_file, product_at = now()`;
    } else {
      const F = f.rows;
      await prisma.$queryRaw`
        insert into crm.lw_catalogue as c (sku, ean, f_style_name, f_colour, f_size, f_category, f_sub_category, f_product_type, f_eta, f_increment, rrp_aud, ws_aud, forecast_file, forecast_at)
        select t.*, ${file}, now() from unnest(${F.map(x => x.sku)}::text[], ${F.map(x => x.ean)}::text[], ${F.map(x => x.styleName)}::text[], ${F.map(x => x.colour)}::text[], ${F.map(x => x.size)}::text[],
          ${F.map(x => x.category)}::text[], ${F.map(x => x.subCategory)}::text[], ${F.map(x => x.productType)}::text[], ${F.map(x => x.eta)}::text[], ${F.map(x => x.increment)}::int[],
          ${F.map(x => dec(x.rrpAud))}::text[]::numeric[], ${F.map(x => dec(x.wsAud))}::text[]::numeric[])
          as t(sku, ean, f_style_name, f_colour, f_size, f_category, f_sub_category, f_product_type, f_eta, f_increment, rrp_aud, ws_aud)
        on conflict (sku) do update set ean = coalesce(c.ean, excluded.ean), f_style_name = excluded.f_style_name, f_colour = excluded.f_colour, f_size = excluded.f_size, f_category = excluded.f_category,
          f_sub_category = excluded.f_sub_category, f_product_type = excluded.f_product_type, f_eta = excluded.f_eta, f_increment = excluded.f_increment, rrp_aud = excluded.rrp_aud, ws_aud = excluded.ws_aud,
          forecast_file = excluded.forecast_file, forecast_at = now()`;
    }
    const skus = f.rows.map(r => r.sku);
    const hasOrders = !!(await prisma.$queryRaw<{ t: string | null }[]>`select to_regclass('crm.lw_order_lines')::text as t`)[0]?.t;   // no Liewood orders table: nothing to fill in yet
    const onOrders = hasOrders ? (await prisma.$queryRaw<{ sku: string }[]>`select distinct sku from crm.lw_order_lines where not display and sku = any(${skus}::text[])`).map(r => r.sku) : [];
    const fed = await feedRange(onOrders);
    return { kind: f.kind, file, tabs: f.tabs, skus: skus.length, onOrders: onOrders.length, fed, problems: f.problems };
  });
}

// ---------- reading the range back ----------
export type RangeItem = {
  sku: string; ean: string | null; name: string | null; colour: string | null; season: string | null; essential: string | null; subbrand: string | null; category: string | null; subCategory: string | null;
  productType: string | null; orderIncrement: number | null; dearIncrement: number | null; imageUrl: string | null; dropEur: string | null; dropAus: string | null; ranged: string | null; status: string | null;
  wspEur?: number | null; distributorEur?: number | null; proposedRrp: number | null;
  notes: string | null; source: string; inDear: boolean; dearRrp: number | null; available: number | null; onOrder: number | null; check: PriceCheck; ordered: { id: string; so: string; qty: number }[]; orderedTotal: number;
};
/** One uploaded Liewood sales order, for the range's columns of units (oldest first, as the Master File adds them). */
export type RangeOrder = { id: string; so: string; name: string | null };
export type RangeView = {
  items: RangeItem[]; orders: RangeOrder[]; files: { kind: 'product_data' | 'forecast'; file: string; skus: number; at: string }[]; catalogueSkus: number; orderSkusNotInRange: number;
  statuses: readonly string[];
  settings?: RangeSettings; pricingReady?: boolean;   // managers only. pricingReady: liewood-range-pricing.sql has been run (typed distributor prices and the settings can be saved)
};
type Row = { sku: string; ean: string | null; name: string | null; colour: string | null; season: string | null; essential: string | null; subbrand: string | null; category: string | null; sub_category: string | null; product_type: string | null;
  order_increment: number | null; drop_eur: string | null; drop_aus: string | null; ranged: string | null; status: string | null; wsp_eur: string | null; distributor_eur: string | null; proposed_rrp: string | null; notes: string | null; source: string;
  dear_sku: string | null; dear_increment: number | null; image_url: string | null; prices: Record<string, number> | null; available: number | null; on_order: number | null; ordered: { id: string; so: string; qty: number }[] | null };
const n = (v: string | null) => (v === null ? null : Number(v));
export async function listRange(isManager: boolean): Promise<RangeView> {
  return guard(async () => {
    const x = await extras();
    const ordered = x.orders
      ? `left join (select sku, json_agg(json_build_object('id', id, 'so', so, 'qty', qty) order by first) as ordered from (select l.sku, o.id::text as id, o.so_number as so, sum(l.qty)::int as qty, min(o.created_at) as first
           from crm.lw_order_lines l join crm.lw_orders o on o.id = l.order_id where not l.display group by l.sku, o.id, o.so_number) q0 group by sku) q on q.sku = r.sku`
      : `left join (select null::text as sku, null::json as ordered) q on false`;
    const [rows, files, extra, orders, settings] = await Promise.all([
      prisma.$queryRawUnsafe<Row[]>(`select r.sku, r.ean, r.name, r.colour, r.season, r.essential, r.subbrand, r.category, r.sub_category, r.product_type, r.order_increment, r.drop_eur, r.drop_aus, r.ranged, r.status,
          r.wsp_eur::text, ${x.distributor ? 'r.distributor_eur::text' : 'null::text'} as distributor_eur, r.proposed_rrp::text, r.notes, r.source,
          p.sku as dear_sku, p.order_increment as dear_increment, p.image_url, p.prices, p.available, p.on_order as on_order, q.ordered
        from crm.lw_range r left join crm.products p on upper(btrim(p.sku)) = r.sku ${ordered} order by r.sku limit 20000`),
      prisma.$queryRaw<{ kind: 'product_data' | 'forecast'; file: string; skus: number; at: Date }[]>`
        select 'product_data' as kind, product_file as file, count(*)::int as skus, max(product_at) as at from crm.lw_catalogue where product_file is not null group by product_file
        union all select 'forecast', forecast_file, count(*)::int, max(forecast_at) from crm.lw_catalogue where forecast_file is not null group by forecast_file order by at desc limit 20`,
      x.orders
        ? prisma.$queryRaw<{ cat: number; missing: number }[]>`select (select count(*) from crm.lw_catalogue)::int as cat, (select count(distinct l.sku) from crm.lw_order_lines l where not l.display and not exists (select 1 from crm.lw_range r where r.sku = l.sku))::int as missing`
        : prisma.$queryRaw<{ cat: number; missing: number }[]>`select (select count(*) from crm.lw_catalogue)::int as cat, 0 as missing`,
      x.orders
        ? prisma.$queryRaw<RangeOrder[]>`select o.id::text as id, o.so_number as so, o.name from crm.lw_orders o
            where exists (select 1 from crm.lw_order_lines l where l.order_id = o.id and not l.display) order by o.created_at, o.so_number`
        : Promise.resolve([] as RangeOrder[]),
      isManager && x.settings
        ? prisma.$queryRaw<{ eur_aud: number; freight: number; ws_rrp: number }[]>`select eur_aud::float8 as eur_aud, freight::float8 as freight, ws_rrp::float8 as ws_rrp from crm.lw_settings where id`
        : Promise.resolve([] as { eur_aud: number; freight: number; ws_rrp: number }[]),
    ]);
    const items = rows.map(r => {
      const rrp = retailPrice(r.prices), proposed = n(r.proposed_rrp), ord = r.ordered ?? [];
      const item: RangeItem = { sku: r.sku, ean: r.ean, name: r.name, colour: r.colour, season: r.season, essential: r.essential, subbrand: r.subbrand, category: r.category, subCategory: r.sub_category,
        productType: r.product_type, orderIncrement: r.order_increment, dearIncrement: r.dear_increment, imageUrl: r.image_url, dropEur: r.drop_eur, dropAus: r.drop_aus, ranged: r.ranged, status: r.status,
        proposedRrp: proposed, notes: r.notes, source: r.source, inDear: !!r.dear_sku, dearRrp: rrp, available: r.available, onOrder: r.on_order, check: priceCheck(proposed, rrp, !!r.dear_sku),
        ordered: ord, orderedTotal: ord.reduce((t, o) => t + o.qty, 0) };
      if (isManager) { item.wspEur = n(r.wsp_eur); item.distributorEur = n(r.distributor_eur); }
      return item;
    });
    const view: RangeView = { items, orders, files: files.map(f => ({ ...f, at: new Date(f.at).toISOString() })), catalogueSkus: extra[0]?.cat ?? 0, orderSkusNotInRange: extra[0]?.missing ?? 0, statuses: RANGE_STATUSES };
    if (isManager) {
      const s = settings[0];
      view.settings = s ? { eurAud: s.eur_aud, freight: s.freight, wsRrp: s.ws_rrp } : DEFAULT_SETTINGS;
      view.pricingReady = x.distributor && x.settings;
    }
    return view;
  });
}

/** A price typed in: 29.95, "$29.95". Blank clears it. */
function typedPrice(v: unknown, what: string): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const x = typeof v === 'number' ? v : Number(String(v).replace(/[$€\s,]/g, ''));
  if (!Number.isFinite(x) || x < 0 || x > 100000) throw new LiewoodError(`The ${what} must be a price, like 29.95.`);
  return Math.round(x * 100) / 100;
}

/** What a manager types in on the range: the drop delivery to Australia (column O), ranged, status, the proposed RRP, a distributor price, notes. */
export async function updateRangeItem(repId: string, b: Record<string, unknown>): Promise<void> {
  const sku = typeof b.sku === 'string' ? b.sku.trim().toUpperCase() : '';
  if (!sku) throw new LiewoodError('Say which SKU to change.');
  const t = (v: unknown, max: number, what: string) => { if (v === undefined) return undefined; if (v !== null && typeof v !== 'string') throw new LiewoodError(`The ${what} must be text.`); const s = (v ?? '').trim(); if (s.length > max) throw new LiewoodError(`Keep the ${what} to ${max} characters.`); return s || null; };
  const dropAus = t(b.dropAus, 60, 'delivery to Australia'), ranged = t(b.ranged, 40, '"confirmed to range"'), status = t(b.status, 60, 'status'), notes = t(b.notes, 1000, 'notes');
  if (status && !(RANGE_STATUSES as readonly string[]).includes(status)) throw new LiewoodError(`Pick a status from the list: ${RANGE_STATUSES.join(', ')}, or none for in range.`);
  const rrp = typedPrice(b.proposedRrp, 'proposed RRP'), dist = typedPrice(b.distributorEur, 'distributor price');
  await guard(async () => {
    if (dist !== undefined && !(await extras()).distributor) throw new LiewoodError(NEEDS_PRICING_SQL, 503);
    const r = await prisma.$queryRaw<{ sku: string }[]>`update crm.lw_range set
        drop_aus = case when ${dropAus !== undefined}::boolean then ${dropAus ?? null}::text else drop_aus end, ranged = case when ${ranged !== undefined}::boolean then ${ranged ?? null}::text else ranged end,
        status = case when ${status !== undefined}::boolean then ${status ?? null}::text else status end, notes = case when ${notes !== undefined}::boolean then ${notes ?? null}::text else notes end,
        proposed_rrp = case when ${rrp !== undefined}::boolean then ${dec(rrp ?? null)}::numeric else proposed_rrp end, updated_at = now(), updated_by = ${repId}::uuid
      where sku = ${sku} returning sku`;
    if (!r.length) throw new LiewoodError(`${sku} is not in the range.`, 404);
    if (dist !== undefined) await prisma.$queryRaw`update crm.lw_range set distributor_eur = ${dec(dist)}::numeric where sku = ${sku}`;
  });
}

/** The three settings behind the AUD prices and the margin: EUR/AUD, the freight factor (0.10 is 10%) and wholesale/RRP. */
export async function updateSettings(repId: string, b: Record<string, unknown>): Promise<RangeSettings> {
  const val = (v: unknown, problem: string, lo: number, hi: number, loOk = false) => {
    if (v === undefined) return undefined;
    const x = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[%\s,]/g, ''));
    if (!Number.isFinite(x) || x > hi || (loOk ? x < lo : x <= lo)) throw new LiewoodError(problem);
    return Math.round(x * 10000) / 10000;
  };
  const eurAud = val(b.eurAud, 'EUR/AUD must be a rate like 1.79.', 0, 10), freight = val(b.freight, 'Freight must be between 0% and 99%.', 0, 0.99, true),
    wsRrp = val(b.wsRrp, 'Wholesale/RRP must be a number like 0.55.', 0, 0.99);
  return guard(async () => {
    if (!(await extras()).settings) throw new LiewoodError(NEEDS_PRICING_SQL, 503);
    const [s] = await prisma.$queryRaw<{ eur_aud: number; freight: number; ws_rrp: number }[]>`
      insert into crm.lw_settings as s (id, eur_aud, freight, ws_rrp, updated_by) values (true, ${eurAud ?? DEFAULT_SETTINGS.eurAud}, ${freight ?? DEFAULT_SETTINGS.freight}, ${wsRrp ?? DEFAULT_SETTINGS.wsRrp}, ${repId}::uuid)
      on conflict (id) do update set eur_aud = coalesce(${eurAud ?? null}::numeric, s.eur_aud), freight = coalesce(${freight ?? null}::numeric, s.freight), ws_rrp = coalesce(${wsRrp ?? null}::numeric, s.ws_rrp),
        updated_at = now(), updated_by = excluded.updated_by
      returning eur_aud::float8 as eur_aud, freight::float8 as freight, ws_rrp::float8 as ws_rrp`;
    return { eurAud: s!.eur_aud, freight: s!.freight, wsRrp: s!.ws_rrp };
  });
}
