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
  // Only the orders that can have an invoice in the window: first invoiced up to a year before it (a later invoice of an earlier order can fall
  // inside it), or, for old orders, ordered in it. The same window the Sales Data comparison chart reads.
  const start = new Date(`${f.from ?? '1900-01-01'}T00:00:00Z`), end = new Date(`${f.to ?? '2999-12-31'}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const inWindow = [
    { invoiceDate: { gte: new Date(start.getTime() - 365 * 86400000), lt: end } },
    { invoiceDate: null, sentAt: { gte: start, lt: end } },
    { source: 'rhino-history', sentAt: { gte: start, lt: end } },
  ];
  const saleFields = { id: true, accountId: true, amount: true, sentAt: true, source: true, number: true, paid: true, invoiceDate: true, fulfillmentStatus: true, goodsTotal: true, taxTotal: true, invoices: true, creditNotes: true };
  const orders = ids.length ? await prisma.quote.findMany({ where: { accountId: { in: ids }, miscType: null, OR: inWindow }, select: saleFields }) : [];
  const rows: InvoicedRow[] = [...salesOf(orders as any[]), ...(await creditSalesFor(ids)) as any[]].map((s: any) => {
    const a = name(s.accountId);
    return { date: dayOf(s.sentAt), month: dayOf(s.sentAt).slice(0, 7), amount: Math.round(s.amount * 100) / 100, accountId: s.accountId ?? null, customer: a?.name ?? '', state: a?.region ?? '', rep: a?.rep?.name ?? '', number: s.number, invoice: s.invoiceNumber ?? '', kind: s.isCredit ? 'Credit note' as const : 'Invoice' as const, counted: 'Sales' as const };
  });
  // Marketing and warranty count in the whole-company figure only (a manager with no state, rep or customer picked), as on Sales Data.
  const overall = isManager && !f.states?.length && !f.repName && !f.customer;
  if (overall) {
    const misc = await prisma.quote.findMany({ where: { AND: [{ OR: [{ miscType: { not: null } }, { account: { misc: true } }] }, { OR: inWindow }] }, select: saleFields });
    const miscAccounts = new Map((await prisma.account.findMany({ where: { id: { in: [...new Set(misc.map(m => m.accountId))] } }, select: { id: true, name: true, region: true, rep: { select: { name: true } } } })).map(a => [a.id, a]));
    for (const s of [...salesOf(misc as any[]), ...(await creditSalesMisc([])) as any[]] as any[]) {
      const a = miscAccounts.get(s.accountId) ?? byId.get(s.accountId);
      rows.push({ date: dayOf(s.sentAt), month: dayOf(s.sentAt).slice(0, 7), amount: Math.round(s.amount * 100) / 100, accountId: s.accountId ?? null, customer: a?.name ?? '', state: a?.region ?? '', rep: a?.rep?.name ?? '', number: s.number, invoice: s.invoiceNumber ?? '', kind: s.isCredit ? 'Credit note' : 'Invoice', counted: 'Marketing and warranty' });
    }
  }
  const has = (v: string, q?: string) => !q || v.toLowerCase().includes(q.trim().toLowerCase());
  return rows.filter(r => (!f.from || r.date >= f.from) && (!f.to || r.date <= f.to) && has(r.rep, f.repName) && has(r.customer, f.customer));
}
