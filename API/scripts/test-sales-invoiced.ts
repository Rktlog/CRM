// Checks the Assistant's sales_invoiced data set against hand-worked figures: it must count as the Sales Data page does
// (issued invoices by invoice date, goods ex GST, credit notes off, marketing and warranty only in the whole-company total).
// Made-up shops and orders, a fake database.
import { prisma } from '../src/lib/prisma';
import { runDataset } from '../src/lib/aiData';
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + d}`); };

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', M = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const accounts = [
  { id: A, name: 'Olive Kids', region: 'NSW / ACT', misc: false, rep: { name: 'Sam Rep' } },
  { id: B, name: 'Harbour Kids', region: 'VIC', misc: false, rep: { name: 'Tom Rep' } },
  { id: M, name: 'Marketing Account', region: 'NSW / ACT', misc: true, rep: null },
];
const base = { source: 'dear', paid: true, taxTotal: 0, creditNotes: [], invoices: [], fulfillmentStatus: 'AUTHORISED', invoiceDate: null, goodsTotal: null };
const orders = [
  { ...base, id: 'o1', accountId: A, number: 'SQ1', amount: 1650, sentAt: new Date('2026-11-20'), invoices: [{ number: 'INV1', date: '2026-11-28', goods: 1000, total: 1100 }, { number: 'INV2', date: '2026-12-02', goods: 500, total: 550 }], creditNotes: [{ number: 'CR1', date: '2026-12-03', goods: 100 }] },
  { ...base, id: 'o2', accountId: B, number: 'SQ2', amount: 330, sentAt: new Date('2026-11-25'), invoices: [{ number: 'INV3', date: '2026-11-30', goods: 300, total: 330 }] },
  { ...base, id: 'o7', accountId: A, number: 'SQ7', amount: 220, sentAt: new Date('2026-06-01'), invoiceDate: null, invoices: [{ number: 'INV7', date: '2026-11-12', goods: 200, total: 220 }] },   // placed in June, invoiced in November, no invoice date on the order
  { ...base, id: 'o3', accountId: B, number: 'SQ3', amount: 999, sentAt: new Date('2026-11-26'), invoices: [] },   // authorised, no invoice issued: counts nothing
];
const miscOrders = [{ ...base, id: 'o4', accountId: M, number: 'SQ4', amount: 44, sentAt: new Date('2026-11-18'), invoices: [{ number: 'INV4', date: '2026-11-20', goods: 40, total: 44 }] }];
const standalone = [{ dear_sale_id: 's1', sale_number: 'SQ9', credit_note_number: 'CR9', day: '2026-11-29', goods: 50, account_id: A }];

const p = prisma as any;
const regionOf = (where: any): string[] | null => (where?.AND ?? []).map((w: any) => w?.region?.in).find(Boolean) ?? where?.region?.in ?? null;
let queried = 0;
let rep: { id: string; role: string } = { id: 'r', role: 'manager' };
p.account = { findMany: async ({ where }: any) => {
  if (where?.id?.in) return accounts.filter(a => where.id.in.includes(a.id));
  const r = regionOf(where); return accounts.filter(a => !a.misc && (!r || r.includes(a.region)));
} };
p.quote = { findMany: async ({ where }: any) => (where.OR ? miscOrders : orders.filter(o => where.id.in.includes(o.id) && where.accountId.in.includes(o.accountId))) };
p.repRegion = { findMany: async () => [{ region: 'NSW / ACT' }] };
p.$queryRaw = async (s: TemplateStringsArray) => {
  const q = s.join('?');
  if (/rep_account_exclusions/.test(q)) return [];
  if (/jsonb_array_elements/.test(q)) { queried++; return [...orders, ...miscOrders].map(o => ({ id: o.id })); }   // the candidate orders (the real SQL is tested separately)
  if (/join crm.accounts a on a.id = n.account_id/.test(q)) return [];   // marketing shops' standalone notes: none
  if (/standalone_credit_notes/.test(q)) return standalone;
  return [];
};
const run = (a: any) => runDataset('sales_invoiced', a, { rep, today: '2026-12-09' });
const byGroup = (r: any) => Object.fromEntries(r.rows.map((x: any) => [x.group, x.sales]));

async function main() {
  let r = await run({ from: '2026-11-01', to: '2026-12-31' });
  ok('manager, whole company, by month: Nov 1490 (1000 + 300 + 200 from an order placed in June - 50 standalone credit + 40 marketing), Dec 400 (500 - 100)', JSON.stringify(byGroup(r)) === JSON.stringify({ '2026-11': 1490, '2026-12': 400 }), JSON.stringify(byGroup(r)));
  ok('total is 1890, and the order with no issued invoice counts nothing', r.summary?.total === 1890, String(r.summary?.total));
  ok('counts: 5 invoices, 2 credit notes', r.summary?.invoices === 5 && r.summary?.creditNotes === 2, JSON.stringify([r.summary?.invoices, r.summary?.creditNotes]));
  r = await run({ from: '2026-11-01', to: '2026-12-31', state: 'NSW / ACT' });
  ok('a state picked: marketing and warranty are left out (Nov 1150, Dec 400)', JSON.stringify(byGroup(r)) === JSON.stringify({ '2026-11': 1150, '2026-12': 400 }), JSON.stringify(byGroup(r)));
  r = await run({ from: '2026-11-29', to: '2026-12-02' });
  ok('the date range is by invoice date, both ends included (29 Nov to 2 Dec: 500 + 300 - 50 = 750)', r.summary?.total === 750 && r.summary?.invoices === 2 && r.summary?.creditNotes === 1, String(r.summary?.total));
  r = await run({ from: '2026-11-01', to: '2026-12-31', by: 'customer', state: 'NSW / ACT' });
  ok('by customer: Olive Kids 1550', r.rows.length === 1 && (r.rows[0] as any).group === 'Olive Kids' && (r.rows[0] as any).sales === 1550, JSON.stringify(r.rows));
  r = await run({ from: '2026-11-01', to: '2026-12-31', by: 'rep' });
  ok('by rep includes the invoice on a shop with no rep as (none)', (r.rows as any[]).some(x => x.group === '(none)' && x.sales === 40), JSON.stringify(r.rows));
  r = await run({ from: '2026-11-01', to: '2026-12-31', by: 'invoice', customer: 'harbour' });
  ok('by invoice, one customer: one row, INV3 for 300', r.rows.length === 1 && (r.rows[0] as any).invoice === 'INV3' && (r.rows[0] as any).amount === 300, JSON.stringify(r.rows));
  r = await run({});
  ok('with no dates it uses this financial year (1 July) to today', r.summary?.from === '2026-07-01' && r.summary?.to === '2026-12-09', JSON.stringify([r.summary?.from, r.summary?.to]));
  rep = { id: 'rep1', role: 'rep' };
  r = await run({ from: '2026-11-01', to: '2026-12-31' });
  ok('a rep sees only their states, with no marketing and warranty (Nov 1150, Dec 400)', JSON.stringify(byGroup(r)) === JSON.stringify({ '2026-11': 1150, '2026-12': 400 }), JSON.stringify(byGroup(r)));
  ok('the candidate orders are looked up by the invoice list, not by order date', queried > 0);
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
main();
