// Trade shows: two SKU lists for each show, filled from an Excel sheet.
//   stand   the exact products on display. They get the "On the stand" label.
//   hidden  products a manager does not want shown at this show. They are left out of that show's Show range, order search and assistant.
// The tables are made by sql/tradeshow-sku-lists.sql. Until it is run, both lists are empty and the old brand list for the stand keeps working.
import * as XLSX from 'xlsx';
import { prisma } from './prisma';
import { TsError } from './tradeshowCore';

export type Kind = 'stand' | 'hidden';
export const kindOk = (k: unknown): Kind => { if (k === 'stand' || k === 'hidden') return k; throw new TsError('That list was not found.', 404); };
const TABLE: Record<Kind, string> = { stand: 'crm.ts_show_stand_skus', hidden: 'crm.ts_show_hidden_skus' };   // fixed names, never from the request
export const MAX_SKUS = 5000;

export type ShowLists = { ready: boolean; stand: Set<string>; hidden: Set<string> };
const EMPTY = (): ShowLists => ({ ready: false, stand: new Set(), hidden: new Set() });
const cache = new Map<string, { at: number; l: ShowLists }>();
export const forgetShowLists = (showId?: string) => { if (showId) cache.delete(showId); else cache.clear(); };

/** Both lists for a show in one trip, kept for 30 seconds (60 if the tables are missing). If the tables are not there yet, the lists are empty. */
export async function showLists(showId: string | null): Promise<ShowLists> {
  if (!showId) return EMPTY();
  const hit = cache.get(showId);
  if (hit && Date.now() - hit.at < (hit.l.ready ? 30_000 : 60_000)) return hit.l;
  let l = EMPTY();
  try {
    const rows = await prisma.$queryRaw<{ k: Kind; sku: string }[]>`
      select 'stand' as k, upper(sku) as sku from crm.ts_show_stand_skus where show_id = ${showId}::uuid
      union all select 'hidden', upper(sku) from crm.ts_show_hidden_skus where show_id = ${showId}::uuid`;
    l = { ready: true, stand: new Set(rows.filter(r => r.k === 'stand').map(r => r.sku)), hidden: new Set(rows.filter(r => r.k === 'hidden').map(r => r.sku)) };
  } catch { /* the set-up file has not been run: nothing extra is hidden or marked */ }
  if (cache.size > 200) cache.clear();
  cache.set(showId, { at: Date.now(), l });
  return l;
}

const norm = (v: unknown) => String(v ?? '').trim().toUpperCase();
const HEADER = /^(sku|skus|product code|item code|code|product sku)$/i;

/** SKUs from an Excel or CSV sheet (base64). The column headed SKU is used; with no such heading, the first column is. Blank cells and repeats are dropped. */
export function skusFromSheet(base64: unknown): string[] {
  if (typeof base64 !== 'string' || !base64) throw new TsError('Choose an Excel or CSV file first.');
  let rows: unknown[][];
  try {
    const wb = XLSX.read(Buffer.from(base64, 'base64'), { type: 'buffer' });
    const ws = wb.Sheets[wb.SheetNames[0]!];
    if (!ws) throw new Error('empty');
    rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false, defval: '' });
  } catch { throw new TsError('That file could not be read. Use an Excel (.xlsx) or CSV file.'); }
  let col = 0, start = 0;
  outer: for (let i = 0; i < Math.min(rows.length, 10); i++) {
    for (let c = 0; c < (rows[i] ?? []).length; c++) if (HEADER.test(String(rows[i]![c] ?? '').trim())) { col = c; start = i + 1; break outer; }
  }
  const out = [...new Set(rows.slice(start).map(r => norm(r[col])).filter(Boolean))];
  if (!out.length) throw new TsError('No SKUs were found. Put the SKUs in a column headed SKU.');
  if (out.length > MAX_SKUS) throw new TsError(`That sheet has ${out.length} SKUs. The most that can be uploaded at once is ${MAX_SKUS}.`);
  return out;
}

export type Checked = { total: number; found: { sku: string; name: string | null; brand: string | null }[]; missing: string[] };
/** Which of these SKUs are real products. */
export async function checkSkus(skus: string[]): Promise<Checked> {
  const up = [...new Set(skus.map(norm).filter(Boolean))].slice(0, MAX_SKUS);
  const rows = up.length ? await prisma.$queryRaw<{ sku: string; name: string | null; brand: string | null }[]>`select upper(sku) as sku, name, brand from crm.products where upper(sku) = any(${up}::text[])` : [];
  const have = new Set(rows.map(r => r.sku));
  return { total: up.length, found: rows.sort((a, b) => a.sku.localeCompare(b.sku)), missing: up.filter(s => !have.has(s)) };
}

export async function listReady(): Promise<boolean> {
  const [r] = await prisma.$queryRaw<{ ok: boolean }[]>`select (to_regclass('crm.ts_show_stand_skus') is not null and to_regclass('crm.ts_show_hidden_skus') is not null) as ok`;
  return !!r?.ok;
}

/** Saves a list. `replace` makes it exactly these SKUs; `add` keeps what is there. Only SKUs that are real products are saved. Returns how many were saved and how many were skipped. */
export async function saveList(showId: string, kind: Kind, skus: unknown, mode: unknown): Promise<{ saved: number; skipped: number; now: number }> {
  if (mode !== 'replace' && mode !== 'add') throw new TsError('Choose whether to replace the list or add to it.');
  const wanted = [...new Set((Array.isArray(skus) ? skus : []).map(norm).filter(Boolean))];
  if (wanted.length > MAX_SKUS) throw new TsError(`The most that can be saved at once is ${MAX_SKUS} SKUs.`);
  if (!wanted.length && mode === 'add') throw new TsError('There are no SKUs to add.');
  const { found } = await checkSkus(wanted);
  const good = found.map(f => f.sku);
  const t = TABLE[kind];
  await prisma.$transaction([
    ...(mode === 'replace' ? [prisma.$executeRawUnsafe(`delete from ${t} where show_id = $1::uuid`, showId)] : []),
    ...(good.length ? [prisma.$executeRawUnsafe(`insert into ${t} (show_id, sku) select $1::uuid, x from unnest($2::text[]) as x on conflict do nothing`, showId, good)] : []),
  ]);
  forgetShowLists(showId);
  const [n] = await prisma.$queryRawUnsafe<{ n: number }[]>(`select count(*)::int as n from ${t} where show_id = $1::uuid`, showId);
  return { saved: good.length, skipped: wanted.length - good.length, now: n?.n ?? 0 };
}

/** A list with product names, for the page and the download. */
export async function listRows(showId: string, kind: Kind): Promise<{ sku: string; name: string | null; brand: string | null }[]> {
  return prisma.$queryRawUnsafe<{ sku: string; name: string | null; brand: string | null }[]>(`select l.sku, p.name, p.brand from ${TABLE[kind]} l left join crm.products p on upper(p.sku) = upper(l.sku) where l.show_id = $1::uuid order by l.sku`, showId);
}
