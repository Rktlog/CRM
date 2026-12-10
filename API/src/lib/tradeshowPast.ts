// Trade shows: the orders of PAST shows. The team's workbook has one tab per show with a row per order (order number, date, customer, total).
// We keep those rows in crm.ts_history_orders (tradeshow-history-orders.sql) and link them to Radar's DEAR orders by order number.
// The products on an order come from DEAR (crm.quote_lines), so the top products, top customers and the list of who to approach are worked out here.
// No costs are read anywhere in this file. The order rows are read by code, not by Claude, so no order can be invented or dropped by a wrong guess.
import * as XLSX from 'xlsx';
import { prisma } from './prisma';
import { cleanText, parseDay, round2, TsError } from './tradeshowCore';
import type { Rep } from './tradeshow';

const SENSITIVE = /pass(word|wd)?\b|\blogin\b|\busername\b|\bBSB\b|account\s*(number|no)\b|card\s*number|\bcvv\b|\bpin\b|\bbank\b/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const NOT_SET_UP = 'Past show orders are not set up in the database yet. Ask whoever looks after Radar to run tradeshow-history-orders.sql.';
export const MAX_ORDERS = 3000;
const NOT_A_SALE = ['DRAFT', 'ESTIMATING', 'ESTIMATED', 'ORDERING', 'VOIDED', 'CREDITED', 'QUOTE'];
const INTERNAL = ['rhino rhino test', 'rhino rhino marketing'];

export type PastOrder = { number: string; orderDate: string | null; customer: string | null; state: string | null; kind: 'new' | 'existing' | null; total: number | null; status: string | null; paid: string | null };

const ORDER_NO = /^[A-Z]{1,3}\d{3,}$/;
const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
/** A date cell: a real date, "2026-02-14", "14 Feb 2026" or "14/02/2026" (day first). Anything else is no date. */
export function cellDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return iso(v.getFullYear(), v.getMonth(), v.getDate());
  const s = String(v ?? '').trim(); let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return iso(+m[1]!, +m[2]! - 1, +m[3]!);
  if ((m = s.match(/^(\d{1,2})[\s-]+([A-Za-z]{3})[a-z]*[\s,-]+(\d{4})$/))) { const mo = MONTHS[m[2]!.toLowerCase()]; return mo === undefined ? null : iso(+m[3]!, mo, +m[1]!); }
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return iso(+m[3]!, +m[2]! - 1, +m[1]!);
  return null;
}
const money = (v: unknown): number | null => { if (typeof v === 'number') return Number.isFinite(v) ? round2(v) : null; const s = String(v ?? '').replace(/[$,\s]/g, ''); if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null; return round2(Number(s)); };

/** The order rows of one tab. Finds the header row (it has "Order Number" and "Customer"), then reads every row below it that has a real order number. */
export function parseOrderRows(rows: unknown[][]): PastOrder[] {
  let h = -1; let cols: Record<string, number> = {};
  for (let i = 0; i < Math.min(rows.length, 10) && h < 0; i++) {
    const c: Record<string, number> = {};
    (rows[i] ?? []).forEach((v, j) => {
      const t = String(v ?? '').trim().toLowerCase(); if (!t) return;
      if (/^order\s*(no\.?|number|#)/.test(t)) c.number ??= j;
      else if (/^customer$|^customer name|^account$/.test(t)) c.customer ??= j;
      else if (/date/.test(t)) c.date ??= j;
      else if (/^status/.test(t)) c.status ??= j;
      else if (/new\s*\/\s*existing|^new or existing/.test(t)) c.kind ??= j;
      else if (/^state/.test(t)) c.state ??= j;
      else if (/^total/.test(t)) c.total ??= j;
      else if (/^paid or|^paid\b/.test(t)) c.paid ??= j;
    });
    if (c.number !== undefined && c.customer !== undefined) { h = i; cols = c; }
  }
  if (h < 0) return [];
  const out: PastOrder[] = []; const seen = new Set<string>();
  for (const r of rows.slice(h + 1)) {
    if (!r) continue;
    const number = String(r[cols.number!] ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (!ORDER_NO.test(number) || seen.has(number)) continue;
    if (SENSITIVE.test(r.map(x => String(x ?? '')).join(' '))) continue;
    seen.add(number);
    const k = String(r[cols.kind ?? -1] ?? '').trim().toLowerCase();
    out.push({
      number, orderDate: cols.date === undefined ? null : cellDate(r[cols.date]), customer: cleanText(r[cols.customer!], 120),
      state: cleanText(cols.state === undefined ? null : r[cols.state], 20), kind: k.startsWith('new') ? 'new' : k.startsWith('exist') ? 'existing' : null,
      total: cols.total === undefined ? null : money(r[cols.total]), status: cleanText(cols.status === undefined ? null : r[cols.status], 40), paid: cleanText(cols.paid === undefined ? null : r[cols.paid], 40),
    });
    if (out.length >= MAX_ORDERS) break;
  }
  return out;
}
/** The orders of one named tab of a workbook (empty if the tab is not there or has no order list). */
export function ordersOfTab(buf: Buffer, tab: string): PastOrder[] {
  const wb = XLSX.read(buf, { type: 'buffer', cellDates: true });
  const name = wb.SheetNames.find(n => n.trim() === tab.trim()); if (!name) return [];
  return parseOrderRows(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name]!, { header: 1, blankrows: false, raw: true }));
}
/** What the save step gets back from the browser: checked again, never trusted. */
export function cleanOrders(v: unknown): PastOrder[] {
  const out: PastOrder[] = []; const seen = new Set<string>();
  for (const o of (Array.isArray(v) ? v : []).slice(0, MAX_ORDERS)) {
    const number = String(o?.number ?? '').trim().toUpperCase();
    if (!ORDER_NO.test(number) || seen.has(number)) continue; seen.add(number);
    const t = o?.total === null || o?.total === undefined ? null : Number(o.total);
    out.push({ number, orderDate: o?.orderDate ? parseDay(o.orderDate, 'order date') : null, customer: cleanText(o?.customer, 120), state: cleanText(o?.state, 20), kind: o?.kind === 'new' ? 'new' : o?.kind === 'existing' ? 'existing' : null,
      total: t !== null && Number.isFinite(t) ? round2(t) : null, status: cleanText(o?.status, 40), paid: cleanText(o?.paid, 40) });
  }
  return out;
}

const tableThere = async () => !!(await prisma.$queryRaw<{ t: string | null }[]>`select to_regclass('crm.ts_history_orders')::text as t`)[0]?.t;
/** Replaces the order list of a past show. Returns how many were saved, or a note if the table has not been created yet. */
export async function savePastOrders(showId: string, orders: PastOrder[]): Promise<{ saved: number; note: string | null }> {
  if (!orders.length) return { saved: 0, note: null };
  if (!(await tableThere())) return { saved: 0, note: NOT_SET_UP };
  await prisma.$transaction([
    prisma.$executeRaw`delete from crm.ts_history_orders where show_id = ${showId}::uuid and not exists (select 1 from crm.ts_shows s where s.id = ${showId}::uuid and not s.is_history)`,
    prisma.$executeRaw`insert into crm.ts_history_orders (show_id, number, order_date, customer, state, kind, total, status, paid)
      select ${showId}::uuid, n, d::date, c, st, k, t, s, p from unnest(${orders.map(o => o.number)}::text[], ${orders.map(o => o.orderDate)}::text[], ${orders.map(o => o.customer)}::text[], ${orders.map(o => o.state)}::text[], ${orders.map(o => o.kind)}::text[], ${orders.map(o => o.total)}::numeric[], ${orders.map(o => o.status)}::text[], ${orders.map(o => o.paid)}::text[]) as x(n, d, c, st, k, t, s, p)
      where exists (select 1 from crm.ts_shows s where s.id = ${showId}::uuid and s.is_history)`,
  ]);
  return { saved: orders.length, note: null };
}

// ---------- reading ----------
export type PastListItem = { id: string; name: string; startsOn: string; endsOn: string; orders: number; sales: number };
export async function listPastShows(): Promise<{ shows: PastListItem[]; ready: boolean }> {
  const ready = await tableThere();
  const rows = await prisma.$queryRaw<{ id: string; name: string; starts_on: Date; ends_on: Date; sales: number | null }[]>`
    select s.id, s.name, s.starts_on, s.ends_on,
           (select sum(d.sales)::float from crm.ts_history_days d where d.show_id = s.id) as sales
    from crm.ts_shows s where s.is_history order by s.starts_on desc limit 200`;
  const counts = ready ? await prisma.$queryRaw<{ show_id: string; n: number }[]>`select show_id, count(*)::int as n from crm.ts_history_orders group by show_id` : [];
  const by = new Map(counts.map(c => [c.show_id, c.n]));
  return { ready, shows: rows.map(r => ({ id: r.id, name: r.name, startsOn: r.starts_on.toISOString().slice(0, 10), endsOn: r.ends_on.toISOString().slice(0, 10), orders: by.get(r.id) ?? 0, sales: round2(Number(r.sales ?? 0)) })) };
}

export type PastShow = {
  show: { id: string; name: string; startsOn: string; endsOn: string };
  ready: boolean; note: string | null;
  orders: { number: string; date: string | null; customer: string | null; accountId: string | null; state: string | null; kind: string | null; sheetTotal: number | null; status: string | null; inRadar: boolean }[];
  matched: number; notInRadar: number;
  topByUnits: { sku: string; name: string; brand: string | null; units: number; sales: number }[];
  topBySales: { sku: string; name: string; brand: string | null; units: number; sales: number }[];
  topBrands: { brand: string; units: number; sales: number }[];
  topCustomers: { accountId: string | null; name: string; orders: number; sales: number; kind: string | null }[];
  approach: { accountId: string | null; name: string; state: string | null; kind: string | null; orders: number; sales: number; lastOrder: string | null; ordersSince: number }[];
};

/** One past show with its orders, what sold best and who ordered. Sales are ex GST from DEAR's order lines; nothing here reads a cost. */
export async function getPastShow(_rep: Rep, id: unknown): Promise<PastShow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new TsError('That show was not found.', 404);
  const [s] = await prisma.$queryRaw<{ id: string; name: string; starts_on: Date; ends_on: Date; is_history: boolean }[]>`select id, name, starts_on, ends_on, is_history from crm.ts_shows where id = ${id}::uuid`;
  if (!s || !s.is_history) throw new TsError('That past show was not found.', 404);
  const show = { id: s.id, name: s.name, startsOn: s.starts_on.toISOString().slice(0, 10), endsOn: s.ends_on.toISOString().slice(0, 10) };
  const empty: PastShow = { show, ready: false, note: NOT_SET_UP, orders: [], matched: 0, notInRadar: 0, topByUnits: [], topBySales: [], topBrands: [], topCustomers: [], approach: [] };
  if (!(await tableThere())) return empty;

  // Each order number matched to the DEAR order in Radar (the live copy is preferred over an old history copy).
  const rows = await prisma.$queryRaw<{ number: string; order_date: Date | null; customer: string | null; state: string | null; kind: string | null; total: number | null; status: string | null; account_id: string | null; account_name: string | null; q_id: string | null }[]>`
    select h.number, h.order_date, h.customer, h.state, h.kind, h.total::float as total, h.status, q.account_id, a.name as account_name, q.id as q_id
    from crm.ts_history_orders h
    left join lateral (select q.id, q.account_id from crm.quotes q where upper(q.number) = upper(h.number) order by (q.source = 'rhino-history'), q.sent_at desc limit 1) q on true
    left join crm.accounts a on a.id = q.account_id
    where h.show_id = ${id}::uuid order by h.order_date nulls last, h.number limit ${MAX_ORDERS}`;
  const orders = rows.map(r => ({ number: r.number, date: r.order_date ? r.order_date.toISOString().slice(0, 10) : null, customer: r.account_name ?? r.customer, accountId: r.account_id, state: r.state, kind: r.kind, sheetTotal: r.total === null ? null : round2(r.total), status: r.status, inRadar: !!r.q_id }));
  const matched = orders.filter(o => o.inRadar).length;

  const freight = [process.env.TS_FREIGHT_SKU?.trim(), process.env.TS_SURCHARGE_SKU?.trim()].filter((x): x is string => !!x).map(x => x.toUpperCase());
  const lines = await prisma.$queryRaw<{ sku: string; name: string; brand: string | null; units: number; sales: number }[]>`
    select l.sku, max(l.product_name) as name, max(l.brand) as brand, sum(l.quantity)::float as units, sum(l.line_total)::float as sales
    from crm.ts_history_orders h
    join lateral (select q.id, q.account_id, q.fulfillment_status from crm.quotes q where upper(q.number) = upper(h.number) order by (q.source = 'rhino-history'), q.sent_at desc limit 1) q on true
    join crm.accounts a on a.id = q.account_id
    join crm.quote_lines l on l.quote_id = q.id
    where h.show_id = ${id}::uuid and upper(coalesce(q.fulfillment_status, '')) <> all(${NOT_A_SALE}::text[]) and lower(a.name) <> all(${INTERNAL}::text[]) and upper(l.sku) <> all(${freight}::text[])
    group by l.sku order by sales desc limit 400`;
  const prod = lines.map(l => ({ sku: l.sku, name: l.name, brand: l.brand, units: Math.round(l.units * 100) / 100, sales: round2(l.sales) }));
  const brands = new Map<string, { units: number; sales: number }>();
  for (const p of prod) { const b = p.brand?.trim() || 'No brand'; const x = brands.get(b) ?? { units: 0, sales: 0 }; x.units += p.units; x.sales += p.sales; brands.set(b, x); }

  // Who ordered: grouped by Radar account when the order was found, otherwise by the name in the sheet. Voided and draft orders do not count.
  const isSale = (st: string | null) => !NOT_A_SALE.includes(String(st ?? '').toUpperCase());
  const cust = new Map<string, { accountId: string | null; name: string; orders: number; sales: number; kind: string | null }>();
  for (const o of orders) {
    if (!isSale(o.status) || !o.customer || INTERNAL.includes(o.customer.toLowerCase())) continue;
    const key = o.accountId ?? `n:${o.customer.toLowerCase()}`; const c = cust.get(key) ?? { accountId: o.accountId, name: o.customer, orders: 0, sales: 0, kind: o.kind };
    c.orders += 1; c.sales += o.sheetTotal ?? 0; cust.set(key, c);
  }
  const custs = [...cust.values()].map(c => ({ ...c, sales: round2(c.sales) })).sort((a, b) => b.sales - a.sales);
  const ids = custs.map(c => c.accountId).filter((x): x is string => !!x);
  const since = ids.length ? await prisma.$queryRaw<{ account_id: string; n: number; last: Date | null; region: string | null }[]>`
    select q.account_id, count(*) filter (where q.sent_at >= ${s.ends_on}::date + 1)::int as n, max(q.sent_at) as last, max(a.region) as region
    from crm.quotes q join crm.accounts a on a.id = q.account_id
    where q.account_id = any(${ids}::uuid[]) and q.source <> 'rhino-history' and q.number not like 'Q%' and upper(coalesce(q.fulfillment_status, '')) <> all(${NOT_A_SALE}::text[])
    group by q.account_id` : [];
  const sinceBy = new Map(since.map(r => [r.account_id, r]));
  const stateOf = new Map(orders.filter(o => o.state).map(o => [o.customer, o.state]));
  const approach = custs.slice(0, 200).map(c => { const r = c.accountId ? sinceBy.get(c.accountId) : undefined;
    return { accountId: c.accountId, name: c.name, state: stateOf.get(c.name) ?? r?.region ?? null, kind: c.kind, orders: c.orders, sales: c.sales, lastOrder: r?.last ? r.last.toISOString().slice(0, 10) : null, ordersSince: r?.n ?? 0 }; });

  return { show, ready: true, note: orders.length ? null : 'This past show has no order list yet. Load its tab again from "Add past shows from Excel".', orders, matched, notInRadar: orders.length - matched,
    topByUnits: [...prod].sort((a, b) => b.units - a.units).slice(0, 10), topBySales: prod.slice(0, 10),
    topBrands: [...brands].map(([brand, v]) => ({ brand, units: Math.round(v.units * 100) / 100, sales: round2(v.sales) })).sort((a, b) => b.sales - a.sales).slice(0, 10),
    topCustomers: custs.slice(0, 10), approach };
}
