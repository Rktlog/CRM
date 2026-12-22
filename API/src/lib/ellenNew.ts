// The "New & Reactivated Business" block of the Ellen page: how many customers started buying (or came back) in each month, and what they bought that month.
//
// The rule, as agreed with Sushan (the 12 months is a first guess, Ellen is to confirm it):
//  - NEW: the customer's very first invoice. Counted once, in the month of that invoice.
//  - REACTIVATED: the first invoice after a gap of MORE than REACTIVATE_AFTER_MONTHS months with no invoice. Counted once, in the month of that invoice.
//    Their later orders do not count again (Ellen's sheet tags every order of a returning customer, so it counts the same customer month after month).
//  - The month is the INVOICE month, like the rest of the Ellen page (the sheet's block used the order date).
//  - Total: what that customer was invoiced (goods ex GST) in that month. Credit notes are not taken off.
//  - Left out: Personal accounts, marketing and warranty accounts, and the two internal accounts.
// Pure sums, so it can be tested with made-up customers. The caller passes each customer's invoice dates and amounts.

import { ELLEN_STATES, ellenRowFor } from './ellenTable';

/** Change this one number if Ellen says it is not 12 months. */
export const REACTIVATE_AFTER_MONTHS = 12;

export type NewBizCustomer = { id: string; region: string | null | undefined; sales: { date: Date; amount: number }[] };
export type NewBizCell = { customers: number; total: number };
/** newRows and reactivatedRows: state row -> customers and total. A customer is in one or the other in a given month, never both. */
export type NewBizMonth = { key: string; year: number; month: number; status: 'done' | 'partial' | 'future'; newRows: Record<string, NewBizCell>; reactivatedRows: Record<string, NewBizCell> };

const r2 = (n: number) => Math.round(n * 100) / 100;
const monthIndex = (d: Date) => d.getFullYear() * 12 + d.getMonth();

/** True when `later` is more than `months` calendar months after `earlier` (same day of month counts as exactly `months`, which is not more). */
export function gapIsOver(earlier: Date, later: Date, months: number): boolean {
  const limit = new Date(earlier.getFullYear(), earlier.getMonth() + months, earlier.getDate());
  return later.getTime() > limit.getTime();
}

/** fy = the year the financial year starts in (2026 = July 2026 to June 2027). Twelve months, July first. */
export function buildNewBusiness(customers: NewBizCustomer[], fy: number, now: Date, months = REACTIVATE_AFTER_MONTHS): { fy: number; months: NewBizMonth[]; rows: string[]; afterMonths: number } {
  const rows = [...ELLEN_STATES];
  const cur = monthIndex(now);
  const out = new Map<number, NewBizMonth>();
  for (let i = 0; i < 12; i++) {
    const m = (6 + i) % 12, y = m >= 6 ? fy : fy + 1;
    const idx = y * 12 + m;
    out.set(idx, {
      key: `${y}-${m}`, year: y, month: m, status: idx < cur ? 'done' : idx > cur ? 'future' : 'partial',
      newRows: Object.fromEntries(rows.map(r => [r, { customers: 0, total: 0 }])), reactivatedRows: Object.fromEntries(rows.map(r => [r, { customers: 0, total: 0 }])),
    });
  }
  for (const c of customers) {
    // Only invoices (money in) decide who is new or back. Zero and negative rows are ignored.
    const sales = c.sales.filter(s => s.amount > 0).sort((a, b) => a.date.getTime() - b.date.getTime());
    if (!sales.length) continue;
    const startMonths = new Map<number, 'new' | 'reactivated'>();   // months in which this customer started or came back
    startMonths.set(monthIndex(sales[0].date), 'new');
    for (let i = 1; i < sales.length; i++) {
      if (gapIsOver(sales[i - 1].date, sales[i].date, months) && !startMonths.has(monthIndex(sales[i].date))) startMonths.set(monthIndex(sales[i].date), 'reactivated');
    }
    const row = ellenRowFor(c.region);
    for (const [idx, kind] of startMonths) {
      const cell = out.get(idx);
      if (!cell) continue;
      const total = sales.filter(s => monthIndex(s.date) === idx).reduce((t, s) => t + s.amount, 0);
      const target = (kind === 'new' ? cell.newRows : cell.reactivatedRows)[row];
      target.customers += 1;
      target.total = r2(target.total + total);
    }
  }
  return { fy, months: [...out.values()], rows, afterMonths: months };
}
