// Sales as the Sales Data page counts them, for the Assistant: each tax invoice on its own date, goods ex GST, credit notes taken off
// (on an order, and standalone), marketing and warranty orders left out except in the whole-company figure. It uses the same functions
// as the Sales Data page (salesOf in salesRules.ts, creditSalesFor and creditSalesMisc in creditSales.ts), so the figures match it.
// What a person can see follows the same territory rule as everything else.
import { prisma } from './prisma';
import { territoryWhere } from './territory';
import { salesOf } from './salesRules';
import { creditSalesFor, creditSalesMisc } from './creditSales';

export type InvoicedRow = { date: string; month: string; amount: number; accountId: string | null; customer: string; state: string; rep: string; number: string; invoice: string; kind: 'Invoice' | 'Credit note'; counted: 'Sales' | 'Marketing and warranty' };
export type InvoicedFilters = { from?: string; to?: string; states?: string[]; repName?: string; customer?: string };

// The same day and month as the Sales Data page uses for an invoice (it reads the date the same way).
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export async function invoicedSales(rep: { id: string; role: string }, f: InvoicedFilters = {}): Promise<InvoicedRow[]> {
  const isManager = rep.role === 'manager';
  const accounts = await prisma.account.findMany({
    where: { AND: [await territoryWhere(rep as any), { misc: false }, ...(f.states?.length ? [{ region: { in: f.states } }] : [])] },
    select: { id: true, name: true, region: true, rep: { select: { name: true } } },
  });
  const byId = new Map(accounts.map(a => [a.id, a]));
  const ids = accounts.map(a => a.id);
  const name = (id: string | null) => byId.get(id ?? '');
  // Only the orders that can give sales in the period, found by looking inside each order's invoice list and credit note list for a date in it
  // (a day either side is allowed here, the exact day is checked below), plus old orders counted whole on their order date. This is the exact
  // test, not a guess from the order's own dates: an order placed months earlier is found when one of its invoices falls in the period.
  const from = f.from ?? '1900-01-01', to = f.to ?? '2999-12-31';
  const shift = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x; };
  const [lo, hi] = [shift(from, -1), shift(to, 2)];
  const loDay = lo.toISOString().slice(0, 10), hiDay = shift(to, 1).toISOString().slice(0, 10);
  const candidate = (await prisma.$queryRaw<{ id: string }[]>`
    select q.id::text as id from crm.quotes q
    where q.account_id is not null and (
      ((q.source = 'rhino-history' or q.number like 'Q%') and q.sent_at >= ${lo} and q.sent_at < ${hi})
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(q.invoices) = 'array' then q.invoices else '[]'::jsonb end) i
                 where left(i->>'date', 10) >= ${loDay} and left(i->>'date', 10) <= ${hiDay})
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(q.credit_notes) = 'array' then q.credit_notes else '[]'::jsonb end) c
                 where left(c->>'date', 10) >= ${loDay} and left(c->>'date', 10) <= ${hiDay}))`).map(r => r.id);
  const saleFields = { id: true, accountId: true, amount: true, sentAt: true, source: true, number: true, paid: true, invoiceDate: true, fulfillmentStatus: true, goodsTotal: true, taxTotal: true, invoices: true, creditNotes: true };
  const orders = ids.length && candidate.length ? await prisma.quote.findMany({ where: { id: { in: candidate }, accountId: { in: ids }, miscType: null }, select: saleFields }) : [];
  const rows: InvoicedRow[] = [...salesOf(orders as any[]), ...(await creditSalesFor(ids)) as any[]].map((s: any) => {
    const a = name(s.accountId);
    return { date: dayOf(s.sentAt), month: dayOf(s.sentAt).slice(0, 7), amount: Math.round(s.amount * 100) / 100, accountId: s.accountId ?? null, customer: a?.name ?? '', state: a?.region ?? '', rep: a?.rep?.name ?? '', number: s.number, invoice: s.invoiceNumber ?? '', kind: s.isCredit ? 'Credit note' as const : 'Invoice' as const, counted: 'Sales' as const };
  });
  // Marketing and warranty count in the whole-company figure only (a manager with no state, rep or customer picked), as on Sales Data.
  const overall = isManager && !f.states?.length && !f.repName && !f.customer;
  if (overall) {
    const misc = !candidate.length ? [] : await prisma.quote.findMany({ where: { id: { in: candidate }, OR: [{ miscType: { not: null } }, { account: { misc: true } }] }, select: saleFields });
    const miscAccounts = new Map((await prisma.account.findMany({ where: { id: { in: [...new Set(misc.map(m => m.accountId))] } }, select: { id: true, name: true, region: true, rep: { select: { name: true } } } })).map(a => [a.id, a]));
    for (const s of [...salesOf(misc as any[]), ...(await creditSalesMisc([])) as any[]] as any[]) {
      const a = miscAccounts.get(s.accountId) ?? byId.get(s.accountId);
      rows.push({ date: dayOf(s.sentAt), month: dayOf(s.sentAt).slice(0, 7), amount: Math.round(s.amount * 100) / 100, accountId: s.accountId ?? null, customer: a?.name ?? '', state: a?.region ?? '', rep: a?.rep?.name ?? '', number: s.number, invoice: s.invoiceNumber ?? '', kind: s.isCredit ? 'Credit note' : 'Invoice', counted: 'Marketing and warranty' });
    }
  }
  const has = (v: string, q?: string) => !q || v.toLowerCase().includes(q.trim().toLowerCase());
  return rows.filter(r => (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to) && has(r.rep, f.repName) && has(r.customer, f.customer));
}
