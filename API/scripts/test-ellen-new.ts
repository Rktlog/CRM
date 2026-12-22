// Tests the rule behind the Ellen "New & Reactivated Business" block, with made-up customers. No database, no internet.
// Run:  npx tsx scripts/test-ellen-new.ts
import { buildNewBusiness, gapIsOver, REACTIVATE_AFTER_MONTHS, type NewBizCustomer } from '../src/lib/ellenNew';

let pass = 0, fail = 0;
const ok = (n: string, c: unknown, x = '') => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (x ? '  ' + x : '')); } };
const d = (y: number, m: number, day = 15) => new Date(y, m - 1, day);   // m is 1 to 12
const now = new Date(2026, 11, 22);                                       // 22 Dec 2026
const cellOf = (r: ReturnType<typeof buildNewBusiness>, y: number, m: number, row: string) => { const x = r.months.find(v => v.year === y && v.month === m - 1)!; return { customers: x.newRows[row].customers + x.reactivatedRows[row].customers, total: x.newRows[row].total + x.reactivatedRows[row].total }; };
const cell = cellOf;
const mon = (r: ReturnType<typeof buildNewBusiness>, y: number, m: number) => r.months.find(x => x.year === y && x.month === m - 1)!;

ok('the rule is 12 months for now', REACTIVATE_AFTER_MONTHS === 12);
ok('exactly 12 months is not more than 12', !gapIsOver(d(2025, 3, 10), d(2026, 3, 10), 12) && gapIsOver(d(2025, 3, 10), d(2026, 3, 11), 12));

const cs: NewBizCustomer[] = [
  { id: 'a', region: 'VIC', sales: [{ date: d(2026, 8, 3), amount: 400 }, { date: d(2026, 8, 20), amount: 100 }, { date: d(2026, 9, 5), amount: 250 }] },      // new in Aug (500 that month), nothing in Sep
  { id: 'b', region: 'NSW', sales: [{ date: d(2024, 1, 10), amount: 300 }, { date: d(2026, 10, 2), amount: 900 }, { date: d(2026, 11, 2), amount: 50 }] },     // back in Oct after 2+ years, Nov is just an order
  { id: 'c', region: 'ACT', sales: [{ date: d(2025, 6, 1), amount: 100 }, { date: d(2026, 7, 20), amount: 200 }] },                                           // 13 months gap: back in Jul
  { id: 'd', region: 'QLD', sales: [{ date: d(2025, 9, 1), amount: 100 }, { date: d(2026, 9, 1), amount: 200 }] },                                            // exactly 12 months: not back
  { id: 'e', region: 'INTL', sales: [{ date: d(2026, 8, 9), amount: 80 }] },                                                                                 // overseas goes to Others
  { id: 'f', region: 'VIC', sales: [{ date: d(2026, 8, 9), amount: -50 }, { date: d(2026, 8, 12), amount: 0 }] },                                            // only credits and zero: never counted
  { id: 'g', region: 'WA', sales: [{ date: d(2024, 2, 1), amount: 100 }, { date: d(2025, 5, 1), amount: 100 }, { date: d(2026, 12, 3), amount: 60 }] },       // 7 months gap then 19: back in Dec, counted once
  { id: 'h', region: 'SA', sales: [{ date: d(2030, 1, 1), amount: 10 }] },                                                                                   // outside the year shown
];
const r = buildNewBusiness(cs, 2026, now);
ok('twelve months, July 2026 first, June 2027 last', r.months.length === 12 && r.months[0].year === 2026 && r.months[0].month === 6 && r.months[11].year === 2027 && r.months[11].month === 5);
ok('a customer is new in the month of their first invoice, with that month\'s total', cell(r, 2026, 8, 'VIC').customers === 1 && cell(r, 2026, 8, 'VIC').total === 500);
ok('their later orders do not count them again', cell(r, 2026, 9, 'VIC').customers === 0);
ok('a customer back after years counts once, in the month they came back', cell(r, 2026, 10, 'NSW, ACT').customers === 1 && cell(r, 2026, 10, 'NSW, ACT').total === 900 && cell(r, 2026, 11, 'NSW, ACT').customers === 0);
ok('a gap of 13 months counts as back', cell(r, 2026, 7, 'NSW, ACT').customers === 1 && cell(r, 2026, 7, 'NSW, ACT').total === 200);
ok('NSW and ACT share one row', cell(r, 2026, 10, 'NSW, ACT').customers === 1);
ok('exactly 12 months is not back', cell(r, 2026, 9, 'QLD').customers === 0);
ok('overseas customers go to Others', cell(r, 2026, 8, 'Others').customers === 1 && cell(r, 2026, 8, 'Others').total === 80);
ok('credit notes and zero rows never make a customer new', cell(r, 2026, 8, 'VIC').customers === 1);
ok('a short gap then a long gap counts once, at the long one', cell(r, 2026, 12, 'WA').customers === 1);
ok('new and back are kept apart in every state', mon(r, 2026, 8).newRows['VIC'].customers === 1 && mon(r, 2026, 8).newRows['VIC'].total === 500 && mon(r, 2026, 8).newRows['Others'].customers === 1 && mon(r, 2026, 8).reactivatedRows['VIC'].customers === 0);
ok('a customer who came back is under reactivated, not new', mon(r, 2026, 10).reactivatedRows['NSW, ACT'].customers === 1 && mon(r, 2026, 10).reactivatedRows['NSW, ACT'].total === 900 && mon(r, 2026, 10).newRows['NSW, ACT'].customers === 0 && mon(r, 2026, 7).reactivatedRows['NSW, ACT'].total === 200 && mon(r, 2026, 12).reactivatedRows['WA'].customers === 1);
ok('months not yet started are marked, this month is partial, past months done', mon(r, 2027, 3).status === 'future' && mon(r, 2026, 12).status === 'partial' && mon(r, 2026, 11).status === 'done');
ok('the rule can be changed: with 24 months, customer c is not back', cell(buildNewBusiness(cs, 2026, now, 24), 2026, 7, 'NSW, ACT').customers === 0);
ok('an empty list gives empty months', buildNewBusiness([], 2026, now).months.every(m => [...Object.values(m.newRows), ...Object.values(m.reactivatedRows)].every(c => c.customers === 0 && c.total === 0)));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
