// Tests the per-show SKU lists (on the stand, and not for this show) against a REAL local Postgres with made-up data. It runs
// sql/tradeshow-sku-lists.sql too, twice, so the set-up file is tested as well. It refuses to run against anything but localhost.
// Run (from API/):  TEST_DATABASE_URL=postgres://postgres:pw@localhost:5432/tsl NODE_PATH=<folder with pg, xlsx> npx tsx scripts/test-show-lists.ts
import * as fs from 'node:fs';
import * as path from 'node:path';

const url = process.env.TEST_DATABASE_URL ?? '';
if (!/^postgres(ql)?:\/\/[^/@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) { console.error('Set TEST_DATABASE_URL to a LOCAL Postgres. This test will not touch anything else.'); process.exit(2); }

let pass = 0, fail = 0;
const ok = (n: string, c: unknown, x = '') => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (x ? '  ' + x : '')); } };
const throws = async (f: () => unknown): Promise<{ msg: string; status?: number } | null> => { try { await f(); return null; } catch (e: any) { return { msg: e?.message ?? 'error', status: e?.status }; } };

// A small stand-in for Prisma that runs the same SQL on the local database. Like Prisma, a query runs when it is awaited, so $transaction keeps its order.
const { Pool } = require('pg');
const pool = new Pool({ connectionString: url });
const LAG = Number(process.env.LATENCY_MS ?? 0);   // pretend every database trip takes this long (the live one takes 160 to 245 ms)
let trips = 0;
const lag = async () => { trips++; if (LAG) await new Promise(r => setTimeout(r, LAG)); };
const lazy = (run: () => Promise<any>) => ({ run, then: (a: any, b: any) => run().then(a, b), catch: (b: any) => run().catch(b), finally: (f: any) => run().finally(f) });
const tpl = (s: TemplateStringsArray, v: unknown[]) => ({ text: s.reduce((t, p, i) => t + '$' + i + p), values: v });
const fake = {
  $queryRaw: (s: TemplateStringsArray, ...v: unknown[]) => lazy(async () => { const q = tpl(s, v); await lag(); return (await pool.query(q.text, q.values)).rows; }),
  $executeRaw: (s: TemplateStringsArray, ...v: unknown[]) => lazy(async () => { const q = tpl(s, v); await lag(); return (await pool.query(q.text, q.values)).rowCount; }),
  $queryRawUnsafe: (sql: string, ...v: unknown[]) => lazy(async () => { await lag(); return (await pool.query(sql, v)).rows; }),
  $executeRawUnsafe: (sql: string, ...v: unknown[]) => lazy(async () => { await lag(); return (await pool.query(sql, v)).rowCount; }),
  $transaction: async (list: any[]) => { const out = []; const c = await pool.connect(); try { await c.query('begin'); for (const x of list) out.push(await x.run()); await c.query('commit'); } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); } return out; },
};
const M = require('module'); const orig = M._load;
M._load = function (r: string, ...a: any[]) { if (r === '@prisma/client') return { PrismaClient: class { constructor() { return fake as any; } }, Prisma: {} }; return orig.call(this, r, ...a); };

const S1 = '11111111-1111-4111-8111-111111111111', S2 = '22222222-2222-4222-8222-222222222222';
const mgr = { id: '33333333-3333-4333-8333-333333333333', role: 'manager' }, rep = { id: '44444444-4444-4444-8444-444444444444', role: 'rep' };

async function main() {
  await pool.query(`drop schema if exists crm cascade; create schema crm;
    create table crm.products (sku text, name text, brand text, status text, lifecycle text, available numeric, prices jsonb, order_increment int, image_url text, eta date, dear_eta text, barcode text);
    create table crm.purchases (id uuid, number text, status text, required_by date); create table crm.purchase_lines (purchase_id uuid, sku text, quantity_ordered numeric, quantity_received numeric);
    create table crm.quotes (id uuid, number text, fulfillment_status text, invoiced_total numeric, amount_due numeric, reference text, sent_at date, source text, account_id uuid);
    create table crm.ts_shows (id uuid primary key, name text, ref_name text);
    create table crm.ts_orders (id uuid, number text, show_id uuid, account_id uuid, kind text, status text, order_date date, dear_quote_id uuid, reference text, dear_reference text);
    create table crm.ts_order_lines (order_id uuid, sku text, qty numeric);
    insert into crm.ts_shows values ('${S1}', 'Show One', 'ONE'), ('${S2}', 'Show Two', 'TWO');
    insert into crm.products (sku, name, brand, status, available) values
      ('A1', 'Pink Candle Set', 'Miffy', 'Active', 10), ('A2', 'Blue Candle Set', 'Miffy', 'Active', 5), ('B1', 'Wooden Bunny', 'Mrs Ertha', 'Active', 3), ('C1', 'Old Candle Set', 'Miffy', 'Deprecated', 1);`);
  const L = await import('../src/lib/tsShowLists');
  const T = await import('../src/lib/tradeshow');
  const XLSX = require('xlsx');
  const sheet = (rows: unknown[][], type: 'xlsx' | 'csv' = 'xlsx') => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S'); return type === 'csv' ? Buffer.from(XLSX.utils.sheet_to_csv(wb.Sheets.S)).toString('base64') : XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }).toString('base64'); };

  console.log('--- before the set-up file is run');
  ok('the lists are empty and not ready', (await L.showLists(S1)).ready === false);
  ok('a manager is told to run the set-up file', (await throws(() => T.checkShowList(mgr, S1, 'stand', { file: sheet([['SKU'], ['A1']]) })))?.status === 503);

  console.log('--- the set-up file (run twice)');
  const sql = fs.readFileSync(path.join(__dirname, '../sql/tradeshow-sku-lists.sql'), 'utf8');
  await pool.query(sql); await pool.query(sql);
  const [c] = (await pool.query('select (select count(*) from crm.ts_show_stand_skus)::int a, (select count(*) from crm.ts_show_hidden_skus)::int b')).rows;
  ok('both tables exist and are empty', c.a === 0 && c.b === 0);
  L.forgetShowLists();
  ok('the lists are now ready and empty', (await L.showLists(S1)).ready === true);

  console.log('--- reading a sheet');
  const sk = L.skusFromSheet;
  ok('the column headed SKU is used, wherever it is; blanks, repeats and lower case are tidied', JSON.stringify(sk(sheet([['Name', 'SKU', 'Qty'], ['x', 'a1', 1], ['y', '', 2], ['z', ' A1 ', 3], ['w', 'b1', 4]]))) === '["A1","B1"]');
  ok('with no heading the first column is used', JSON.stringify(sk(sheet([['a1'], ['b1']]))) === '["A1","B1"]');
  ok('a CSV file works', JSON.stringify(sk(sheet([['sku', 'name'], ['a1', 'x'], ['a2', 'y']], 'csv'))) === '["A1","A2"]');
  ok('an empty sheet is refused with a plain message', /No SKUs were found/.test((await throws(() => sk(sheet([['SKU']]))))?.msg ?? ''));
  ok('no file is refused', !!(await throws(() => sk('')))  && !!(await throws(() => sk(undefined))));
  ok('more than 5000 SKUs is refused', /most that can be uploaded/.test((await throws(() => sk(sheet([['SKU'], ...Array.from({ length: 5001 }, (_, i) => ['X' + i])]))))?.msg ?? ''));

  console.log('--- checking and saving');
  const chk = await T.checkShowList(mgr, S1, 'stand', { file: sheet([['SKU'], ['a1'], ['B1'], ['nope']]) });
  ok('the check says which SKUs are products and which are not, and saves nothing', chk.found === 2 && chk.total === 3 && chk.missing[0] === 'NOPE' && (await L.showLists(S1)).stand.size === 0);
  ok('a rep cannot check, save or download', (await throws(() => T.checkShowList(rep, S1, 'stand', { file: sheet([['SKU'], ['A1']]) })))?.status === 403 && (await throws(() => T.saveShowList(rep, S1, 'stand', { skus: ['A1'], mode: 'replace' })))?.status === 403 && (await throws(() => T.showListRows(rep, S1, 'hidden')))?.status === 403);
  ok('an unknown list or show is refused', (await throws(() => T.saveShowList(mgr, S1, 'other', { skus: ['A1'], mode: 'add' })))?.status === 404 && (await throws(() => T.saveShowList(mgr, 'not-a-uuid', 'stand', { skus: ['A1'], mode: 'add' })))?.status === 404 && (await throws(() => T.saveShowList(mgr, '99999999-9999-4999-8999-999999999999', 'stand', { skus: ['A1'], mode: 'add' })))?.status === 404);
  ok('no mode is refused', !!(await throws(() => T.saveShowList(mgr, S1, 'stand', { skus: ['A1'] }))));
  let r = await T.saveShowList(mgr, S1, 'stand', { skus: ['A1', 'zzz'], mode: 'replace' });
  ok('replace saves real products only and says how many were skipped', r.saved === 1 && r.skipped === 1 && r.now === 1);
  r = await T.saveShowList(mgr, S1, 'stand', { skus: ['B1'], mode: 'add' });
  ok('add keeps what was there', r.now === 2 && (await L.showLists(S1)).stand.size === 2);
  r = await T.saveShowList(mgr, S1, 'stand', { skus: ['B1', 'b1'], mode: 'replace' });
  ok('replace swaps the whole list, repeats count once', r.now === 1 && [...(await L.showLists(S1)).stand].join() === 'B1');
  ok('the other show is not touched', (await L.showLists(S2)).stand.size === 0);
  r = await T.saveShowList(mgr, S1, 'stand', { skus: [], mode: 'replace' });
  ok('replacing with nothing empties the list', r.now === 0 && (await L.showLists(S1)).stand.size === 0);
  ok('adding nothing is refused', !!(await throws(() => T.saveShowList(mgr, S1, 'stand', { skus: [], mode: 'add' }))));
  await T.saveShowList(mgr, S1, 'hidden', { skus: ['A2'], mode: 'replace' });
  const rows = await T.showListRows(mgr, S1, 'hidden');
  ok('the download rows have names and a clean file name', rows.rows.length === 1 && rows.rows[0]!.name === 'Blue Candle Set' && rows.name === 'ONE-not-for-this-show', JSON.stringify(rows));
  const info = await T.showListInfo(S1);
  ok('the counts are shown to anyone', info.ready && info.stand === 0 && info.hidden === 1);

  console.log('--- what a rep sees');
  const search = async (q: string, show?: string) => (await T.searchProducts(q, show)).map(p => p.sku + (p.onStand === undefined ? '' : p.onStand ? '+' : '-')).sort().join();
  // S1 hides A2 (saved above). S2 hides nothing and has no stand list yet.
  ok('a SKU hidden for one show is gone from that show only (and a deprecated product is always gone)', (await search('candle', S1)) === 'A1-' && (await search('candle', S2)) === 'A1-,A2-' && (await search('candle')) === 'A1,A2', `${await search('candle', S1)} | ${await search('candle', S2)} | ${await search('candle')}`);
  const r0 = await T.productRange('', S2);
  ok('with no stand list the Show range opens on nothing but the brand list', r0.products.length === 0 && r0.standCount === 0 && r0.brands.length === 2 && r0.more === false);
  const range1 = await T.productRange('Miffy', S1), range2 = await T.productRange('Miffy', S2);
  ok('a brand in the Show range leaves out the hidden SKU for that show only', range1.products.map(p => p.sku).join() === 'A1' && range2.products.map(p => p.sku).sort().join() === 'A1,A2');
  await T.saveShowList(mgr, S2, 'stand', { skus: ['A1', 'B1'], mode: 'replace' });
  const open2 = await T.productRange('', S2);
  ok('with a stand list the Show range opens on exactly those products, all marked on the stand', open2.products.map(p => p.sku).join() === 'A1,B1' && open2.standSkus.sort().join() === 'A1,B1' && open2.standCount === 2, JSON.stringify([open2.products.map(p => p.sku), open2.standSkus, open2.standCount]));
  const brand2 = await T.productRange('Miffy', S2);
  ok('picking a brand shows the whole brand, and only the stand SKUs carry the label', brand2.products.map(p => p.sku).sort().join() === 'A1,A2' && brand2.standSkus.join() === 'A1' && (await search('candle', S2)) === 'A1+,A2-', `${brand2.standSkus} | ${await search('candle', S2)}`);
  ok('a search looks through everything, not only the stand', (await T.productRange('', S2, 'bunny')).products.length === 1 && (await T.productRange('', S2, 'candle')).products.length === 2);
  await T.saveShowList(mgr, S1, 'stand', { skus: ['A2', 'A1'], mode: 'replace' });
  ok('a stand SKU that is hidden for the show does not appear on the stand view', (await T.productRange('', S1)).products.map(p => p.sku).join() === 'A1');
  const v1 = await T.productVariants('A1', S1), v2 = await T.productVariants('A1', S2);
  ok('other colours: the hidden one is left out for show one, offered (not on the stand) for show two', v1.others.length === 0 && v2.others.map(o => o.sku).join() === 'A2' && v2.others[0]!.onStand === false, JSON.stringify([v1.others.length, v2.others.map(o => [o.sku, o.onStand])]));
  await T.saveShowList(mgr, S2, 'stand', { skus: ['A2'], mode: 'add' });
  ok('other colours: a colour on the stand list is marked', (await T.productVariants('A1', S2)).others[0]?.onStand === true);
  await T.saveShowList(mgr, S1, 'hidden', { skus: [], mode: 'replace' });
  ok('emptying the hidden list brings the product back at once', (await search('candle', S1)) === 'A1+,A2+');

  console.log('--- the search box');
  ok('words in any order find the product ("blue candle" finds Blue Candle Set; "set pink")', (await search('candle blue')) === 'A2' && (await search('set pink')) === 'A1');
  ok('a SKU, part of a name, upper case and extra spaces all work', (await search('  A2  ')) === 'A2' && (await search('BUNNY')) === 'B1' && (await search('mrs ertha bunny')) === 'B1');
  ok('every word must match: a word that is nowhere finds nothing', (await search('candle zebra')) === '');
  ok('one letter is too short, and % and _ are not wildcards', (await search('c')) === '' && (await search('%%')) === '' && (await search('can_le')) === '');
  await pool.query(`insert into crm.products (sku, name, brand, status, available) values ('SUR', '1.5% Credit Card surcharge', null, 'Active', 0)`);   // a product with no brand (like the card surcharge) must not match every search
  ok('a product with no brand only matches when its own SKU or name does', (await search('candle')) === 'A1,A2' && (await search('miffy')) === 'A1,A2,C1'.replace(',C1', '') && (await search('surcharge')) === 'SUR' && (await T.productRange('', S1, 'candle')).products.length === 2);
  const pageRows = Array.from({ length: 70 }, (_, i) => `('P${String(i).padStart(2, '0')}', 'Page Toy ${String(i).padStart(2, '0')}', 'Pager', 'Active', 1)`).join(',');
  await pool.query(`insert into crm.products (sku, name, brand, status, available) values ${pageRows}`);
  L.forgetShowLists();
  const p1 = await T.productRange('Pager', S1), p2 = await T.productRange('Pager', S1, '', 60);
  ok('a long brand comes in pages of 60: the first says there is more, the second finishes with the rest and no repeats', p1.products.length === 60 && p1.more === true && p2.products.length === 10 && p2.more === false && new Set([...p1.products, ...p2.products].map(p => p.sku)).size === 70);

  // How long a rep waits (warm: the lists and hidden settings are already remembered). Only printed when LATENCY_MS is set.
  if (LAG) {
    await T.saveShowList(mgr, S2, 'stand', { skus: ['A1'], mode: 'replace' });
    await search('candle', S2); await T.productRange('Miffy', S2);   // warm up
    const time = async (n: string, f: () => Promise<unknown>) => { const t0 = Date.now(), k = trips; await f(); console.log(`TIME  ${n}: ${Date.now() - t0} ms, ${trips - k} database queries (each pretends to take ${LAG} ms)`); };
    await time('search by name', () => search('candle', S2));
    await time('show range, one brand', () => T.productRange('Miffy', S2));
    await time('show range, brand list only', () => T.productRange('', S2));
  }
}
main().then(() => { console.log(`\n${pass} passed, ${fail} failed`); return pool.end(); }).then(() => process.exit(fail ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
