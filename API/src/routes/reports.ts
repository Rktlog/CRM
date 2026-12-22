import { Router } from 'express';
import { hiddenAccountIds } from '../lib/territory';
import { prisma } from '../lib/prisma';
import { isHistory, isOwing } from '../lib/orderSource';
import { NOT_A_SALE, isChargeLine, isHistoryOrder, salesOf } from '../lib/salesRules';
import { creditSalesFor, creditSalesMisc } from '../lib/creditSales';
import { buildEllen, ellenRowFor, CUSTOM_BRAND, type EllenSale } from '../lib/ellenTable';
import { buildNewBusiness, type NewBizCustomer } from '../lib/ellenNew';

export const reportsRouter = Router();

type Range = '3m' | '6m' | '12m' | 'fy_quarter' | 'fy_year' | 'last_fy_quarter' | 'last_fy_year';

function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function addMonths(d: Date, n: number) {
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
function monthLabel(d: Date) {
  return d.toLocaleDateString('en-AU', { month: 'short', year: '2-digit' });
}

// Australian financial year: 1 July - 30 June.
function fyStart(forDate: Date): Date {
  const year = forDate.getMonth() >= 6 ? forDate.getFullYear() : forDate.getFullYear() - 1;
  return new Date(year, 6, 1); // July
}

// Turns a selected calendar year + a "calendar" | "fiscal" toggle
// into a real, bounded window — start AND end, so a past year's
// data can't leak into "this year" the way an unbounded >=
// comparison would. Fiscal treats the selected year as the year the
// FY STARTS in (year=2026 -> FY 2026/27, Jul 2026-Jun 2027) —
// labelled explicitly so which one is shown is never ambiguous.
function getPeriodWindow(year: number, period: 'calendar' | 'fiscal' | 'alltime') {
  if (period === 'alltime') {
    const now = new Date();
    return {
      start: new Date(2000, 0, 1), end: new Date(now.getFullYear() + 1, 0, 1),
      priorStart: new Date(2000, 0, 1), priorEnd: new Date(2000, 0, 1), // no prior period for "all time"
      label: 'All time (to date)', priorLabel: '—',
    };
  }
  if (period === 'calendar') {
    return {
      start: new Date(year, 0, 1), end: new Date(year + 1, 0, 1),
      priorStart: new Date(year - 1, 0, 1), priorEnd: new Date(year, 0, 1),
      label: `${year}`, priorLabel: `${year - 1}`,
    };
  }
  return {
    start: new Date(year, 6, 1), end: new Date(year + 1, 6, 1),
    priorStart: new Date(year - 1, 6, 1), priorEnd: new Date(year, 6, 1),
    label: `FY ${year}/${String(year + 1).slice(2)}`, priorLabel: `FY ${year - 1}/${String(year).slice(2)}`,
  };
}
function fyQuarterStart(forDate: Date): Date {
  const fyStartDate = fyStart(forDate);
  const monthsSinceFyStart = (forDate.getFullYear() - fyStartDate.getFullYear()) * 12 + (forDate.getMonth() - fyStartDate.getMonth());
  const quarterIndex = Math.floor(monthsSinceFyStart / 3);
  return addMonths(fyStartDate, quarterIndex * 3);
}

function resolveRange(range: Range, now: Date) {
  let currentStart: Date, currentEnd: Date, previousStart: Date, previousEnd: Date, bucketMonths: number;

  switch (range) {
    case '3m':
      currentEnd = startOfMonth(addMonths(now, 1));
      currentStart = addMonths(currentEnd, -3);
      previousEnd = currentStart;
      previousStart = addMonths(previousEnd, -3);
      bucketMonths = 1;
      break;
    case '6m':
      currentEnd = startOfMonth(addMonths(now, 1));
      currentStart = addMonths(currentEnd, -6);
      previousEnd = currentStart;
      previousStart = addMonths(previousEnd, -6);
      bucketMonths = 1;
      break;
    case '12m':
      currentEnd = startOfMonth(addMonths(now, 1));
      currentStart = addMonths(currentEnd, -12);
      previousEnd = currentStart;
      previousStart = addMonths(previousEnd, -12);
      bucketMonths = 1;
      break;
    case 'fy_quarter':
      currentStart = fyQuarterStart(now);
      currentEnd = addMonths(currentStart, 3);
      previousStart = addMonths(currentStart, -12);
      previousEnd = addMonths(previousStart, 3);
      bucketMonths = 1;
      break;
    case 'fy_year':
      currentStart = fyStart(now);
      // Whole fiscal year, July through June — not year-to-date. If
      // the current FY isn't finished yet, the remaining months will
      // show as $0 on the chart, which is correct: there's no data
      // there yet, not a comparison error.
      currentEnd = addMonths(currentStart, 12);
      previousStart = addMonths(currentStart, -12);
      previousEnd = currentStart;
      bucketMonths = 1;
      break;
    case 'last_fy_quarter':
      // The most recently COMPLETED quarter, not the in-progress one
      // — useful mid-quarter when "this quarter" is mostly $0 so far.
      currentStart = addMonths(fyQuarterStart(now), -3);
      currentEnd = addMonths(currentStart, 3);
      previousStart = addMonths(currentStart, -12);
      previousEnd = addMonths(previousStart, 3);
      bucketMonths = 1;
      break;
    case 'last_fy_year':
      // The most recently COMPLETED fiscal year, not the current one.
      currentStart = addMonths(fyStart(now), -12);
      currentEnd = fyStart(now);
      previousStart = addMonths(currentStart, -12);
      previousEnd = currentStart;
      bucketMonths = 1;
      break;
  }

  return { currentStart, currentEnd, previousStart, previousEnd, bucketMonths };
}

// Who sees what on Sales Data: managers see every state; reps see the
// states they're assigned to (rep_regions), and can only narrow within
// them. A rep with no states assigned sees nothing until a manager sets
// them up. Enforced here, not only hidden in the page.
async function salesScope(req: any, requested?: string[]): Promise<{ regions?: string[]; repId?: string; myRegions: string[] | null; hidden: string[] }> {
  if (req.rep!.role === 'manager') return { regions: requested, myRegions: null, hidden: [] };
  const assigned = (await prisma.repRegion.findMany({ where: { repId: req.rep!.id }, select: { region: true } })).map(r => r.region);
  // Accounts a manager has hidden from this rep stay out of their figures too.
  const hidden = await hiddenAccountIds(req.rep!.id);
  if (!assigned.length) return { regions: ['__none__'], myRegions: [], hidden };
  const regions = requested ? requested.filter(r => assigned.includes(r)) : assigned;
  return { regions: regions.length ? regions : ['__none__'], myRegions: assigned, hidden };
}

reportsRouter.get('/sales', async (req, res) => {
  const range = (req.query.range as Range) || '3m';
  if (!['3m', '6m', '12m', 'fy_quarter', 'fy_year', 'last_fy_quarter', 'last_fy_year'].includes(range)) {
    return res.status(400).json({ error: 'Invalid range' });
  }

  const now = new Date();
  const { currentStart, currentEnd, previousStart, previousEnd } = resolveRange(range, now);

  // Same scoping as /ledger (see salesScope). Optional ?region= follows
  // the region picked on the page. Excludes misc (marketing/warranty)
  // accounts: real transactions, but they don't count toward performance.
  const regionParam = req.query.region as string | undefined;
  const scope = await salesScope(req, regionParam ? regionParam.split(',') : undefined);
  // The same filters as the Sales Data page, so this chart and the Monthly invoiced total show the same sales for the same choices:
  // ?repId= (managers only) and ?category=Pharmacy|Toy ("Uncategorized" = none set).
  const requestedRepId = req.query.repId as string | undefined;
  const effectiveRepId = scope.repId ?? (req.rep!.role === 'manager' ? requestedRepId || undefined : undefined);
  const picked = typeof req.query.category === 'string' && req.query.category
    ? req.query.category.split('|').map(c => c.trim()).filter(Boolean)
    : [];
  const named = picked.filter(c => c !== 'Uncategorized');
  const withNone = picked.includes('Uncategorized');
  const accounts = await prisma.account.findMany({
    where: {
      misc: false,
      ...(scope.regions ? { region: { in: scope.regions } } : {}),
      ...(scope.hidden.length ? { id: { notIn: scope.hidden } } : {}),
      ...(effectiveRepId ? { repId: effectiveRepId } : {}),
      ...(picked.length
        ? { OR: [
            ...(named.length ? [{ category: { in: named } }] : []),
            ...(withNone ? [{ category: null }, { category: '' }] : []),
          ] }
        : {}),
    },
    select: { id: true },
  });
  const accountIds = accounts.map(a => a.id);

  // Same definition as Sales Data: each tax invoice, on its own date, goods ex GST.
  const standaloneCredits = await creditSalesFor(accountIds);   // credit notes that are on no order, as negative sales
  const inWindow = [
    // first invoiced up to a year before the window (a later invoice of an
    // earlier order can fall inside it), or (history) ordered in it
    { invoiceDate: { gte: new Date(previousStart.getTime() - 365 * 86400000), lt: currentEnd } },
    { invoiceDate: null, sentAt: { gte: previousStart, lt: currentEnd } },
    { source: 'rhino-history', sentAt: { gte: previousStart, lt: currentEnd } },
  ];
  const saleFields = { amount: true, sentAt: true, source: true, number: true, paid: true, invoiceDate: true,
                       fulfillmentStatus: true, goodsTotal: true, taxTotal: true, invoices: true, creditNotes: true };
  // Marketing and warranty (orders with a misc type, and accounts marked misc) count in the company-wide figures only, exactly as on the Sales Data
  // page: when no state, rep or category is picked. Without this the chart was lower than Monthly invoiced total by their amount.
  const overall = !scope.regions && !effectiveRepId && !picked.length;
  const miscSales = overall
    ? [...salesOf(await prisma.quote.findMany({
        where: { AND: [{ OR: [{ miscType: { not: null } }, { account: { misc: true } }] }, { OR: inWindow }], ...(scope.hidden.length ? { accountId: { notIn: scope.hidden } } : {}) },
        select: saleFields,
      })), ...((await creditSalesMisc(scope.hidden)) as unknown as { amount: number; sentAt: Date }[])]
    : [];
  const quotes: { amount: number; sentAt: Date }[] = [...salesOf(await prisma.quote.findMany({
    where: { accountId: { in: accountIds }, miscType: null, OR: inWindow },
    select: saleFields,
  })), ...standaloneCredits, ...miscSales].filter(q => q.sentAt >= previousStart && q.sentAt < currentEnd);

  const currentQuotes = quotes.filter(q => q.sentAt >= currentStart && q.sentAt < currentEnd);
  const previousQuotes = quotes.filter(q => q.sentAt >= previousStart && q.sentAt < previousEnd);

  const currentTotal = currentQuotes.reduce((s, q) => s + q.amount, 0);
  const previousTotal = previousQuotes.reduce((s, q) => s + q.amount, 0);
  const changePct = previousTotal > 0 ? Math.round(((currentTotal - previousTotal) / previousTotal) * 100) : null;

  // Month-by-month buckets, current and previous period aligned by
  // relative position (month 1 of this period next to month 1 of the
  // comparison period) so they can be charted side by side.
  const monthCount = Math.round((currentEnd.getFullYear() * 12 + currentEnd.getMonth() - (currentStart.getFullYear() * 12 + currentStart.getMonth())));
  const buckets = [];
  for (let i = 0; i < monthCount; i++) {
    const curMonthStart = addMonths(currentStart, i);
    const curMonthEnd = addMonths(currentStart, i + 1);
    const prevMonthStart = addMonths(previousStart, i);
    const prevMonthEnd = addMonths(previousStart, i + 1);

    const curSum = currentQuotes.filter(q => q.sentAt >= curMonthStart && q.sentAt < curMonthEnd).reduce((s, q) => s + q.amount, 0);
    const prevSum = previousQuotes.filter(q => q.sentAt >= prevMonthStart && q.sentAt < prevMonthEnd).reduce((s, q) => s + q.amount, 0);

    buckets.push({ label: monthLabel(curMonthStart), current: curSum, previous: prevSum });
  }

  // Earliest data actually available, so the frontend can warn if the
  // comparison period reaches back further than real synced history.
  const earliestQuote = await prisma.quote.findFirst({
    where: { accountId: { in: accountIds } },
    orderBy: { sentAt: 'asc' },
    select: { sentAt: true },
  });

  res.json({
    range,
    currentLabel: `${monthLabel(currentStart)} – ${monthLabel(addMonths(currentEnd, -1))}`,
    previousLabel: `${monthLabel(previousStart)} – ${monthLabel(addMonths(previousEnd, -1))}`,
    currentTotal,
    previousTotal,
    changePct,
    buckets,
    earliestDataAt: earliestQuote?.sentAt ?? null,
    comparisonReachesBeforeData: earliestQuote ? previousStart < earliestQuote.sentAt : false,
  });
});

// Manager-only: the Ellen table. Monthly sales by state group for three financial years side by side, laid out like Ellen's Dashboard by Month sheet.
// Whole company, counted exactly like Sales Data's Monthly invoiced total: invoice goods ex GST on the invoice date, credit notes negative,
// marketing and warranty included. The rows follow the sheet's rules exactly (see ellenTable.ts). ?fy= is the year the financial year starts in (2026 = July 2026 to June 2027).
reportsRouter.get('/ellen', async (req, res) => {
  if (req.rep!.role !== 'manager') return res.status(403).json({ error: 'The Ellen report is for managers' });
  const now = new Date();
  const fy = Number(req.query.fy) || fyStart(now).getFullYear();
  if (!Number.isInteger(fy) || fy < 2000 || fy > now.getFullYear() + 1) return res.status(400).json({ error: 'Invalid year' });
  const from = new Date(fy - 2, 6, 1);
  const to = new Date(fy + 1, 6, 1);

  const accounts = await prisma.account.findMany({ select: { id: true, region: true, misc: true } });
  const regionOf = new Map(accounts.map(a => [a.id, a.region]));
  const inWindow = [
    { invoiceDate: { gte: new Date(from.getTime() - 365 * 86400000), lt: to } },   // same net as /sales: a later invoice of an earlier order can fall inside
    { invoiceDate: null, sentAt: { gte: from, lt: to } },
    { source: 'rhino-history', sentAt: { gte: from, lt: to } },
  ];
  const quotes = await prisma.quote.findMany({
    where: { OR: inWindow },
    select: { id: true, accountId: true, amount: true, sentAt: true, source: true, number: true, paid: true, invoiceDate: true,
              fulfillmentStatus: true, goodsTotal: true, taxTotal: true, invoices: true, creditNotes: true },
  });
  // The custom MeeQ brand, as the sheet does it: by the product's brand ("Miffy Plush - Custom"), line by line. For each order, the custom share is the
  // custom lines' value over all its goods lines; each invoice and credit note of the order is split in that proportion (an order is often invoiced in parts).
  const customOrders = (await prisma.quoteLine.findMany({ where: { brand: { equals: CUSTOM_BRAND, mode: 'insensitive' } }, select: { quoteId: true }, distinct: ['quoteId'] })).map(l => l.quoteId);
  const shareOf = new Map<string, number>();
  if (customOrders.length) {
    const lines = await prisma.quoteLine.findMany({ where: { quoteId: { in: customOrders } }, select: { quoteId: true, brand: true, sku: true, productName: true, lineTotal: true } });
    const goods = new Map<string, number>(), custom = new Map<string, number>();
    for (const l of lines) {
      if (isChargeLine(l)) continue;
      goods.set(l.quoteId, (goods.get(l.quoteId) ?? 0) + l.lineTotal);
      if ((l.brand ?? '').trim().toLowerCase() === CUSTOM_BRAND.toLowerCase()) custom.set(l.quoteId, (custom.get(l.quoteId) ?? 0) + l.lineTotal);
    }
    for (const [id, c] of custom) { const g = goods.get(id) ?? 0; if (g > 0) shareOf.set(id, Math.min(1, c / g)); }
  }
  const credits = [...await creditSalesFor(accounts.filter(a => !a.misc).map(a => a.id)), ...await creditSalesMisc([])];

  const sales: EllenSale[] = [
    ...salesOf(quotes).map(s => ({ amount: s.amount, sentAt: s.sentAt, row: ellenRowFor(regionOf.get(s.accountId)), custom: s.amount * (shareOf.get(s.id) ?? 0) })),
    ...credits.map(c => ({ amount: c.amount, sentAt: c.sentAt, row: ellenRowFor(regionOf.get(c.accountId)) })),
  ].filter(s => s.sentAt >= from && s.sentAt < to);
  res.json({ ...buildEllen(sales, fy, now), asOf: now.toISOString() });
});

// Manager-only: the "New & Reactivated Business" block of the Ellen page. A customer is NEW in the month of their first invoice ever, and REACTIVATED in the
// month of their first invoice after more than 12 months without one (see ellenNew.ts). Needs each customer's whole invoice history, so it is its own call
// and the main Ellen table does not wait for it. Personal, marketing and warranty accounts and the two internal accounts are left out.
reportsRouter.get('/ellen/new-business', async (req, res) => {
  if (req.rep!.role !== 'manager') return res.status(403).json({ error: 'The Ellen report is for managers' });
  const now = new Date();
  const fy = Number(req.query.fy) || fyStart(now).getFullYear();
  if (!Number.isInteger(fy) || fy < 2000 || fy > now.getFullYear() + 1) return res.status(400).json({ error: 'Invalid year' });
  const INTERNAL = ['rhino rhino test', 'rhino rhino marketing'];
  const accounts = (await prisma.account.findMany({ select: { id: true, name: true, region: true, misc: true, category: true } }))
    .filter(a => !a.misc && (a.category ?? '').trim().toLowerCase() !== 'personal' && !INTERNAL.includes(a.name.trim().toLowerCase()));
  const ids = new Set(accounts.map(a => a.id));
  const quotes = await prisma.quote.findMany({
    where: { accountId: { in: [...ids] } },
    select: { accountId: true, amount: true, sentAt: true, source: true, number: true, paid: true, invoiceDate: true,
              fulfillmentStatus: true, goodsTotal: true, taxTotal: true, invoices: true, creditNotes: true },
  });
  const salesBy = new Map<string, { date: Date; amount: number }[]>();
  for (const s of salesOf(quotes)) {
    if (s.isCredit || s.amount <= 0) continue;
    const l = salesBy.get(s.accountId) ?? [];
    l.push({ date: s.sentAt, amount: s.amount });
    salesBy.set(s.accountId, l);
  }
  const customers: NewBizCustomer[] = accounts.filter(a => salesBy.has(a.id)).map(a => ({ id: a.id, region: a.region, sales: salesBy.get(a.id)! }));
  res.json({ ...buildNewBusiness(customers, fy, now), asOf: now.toISOString() });
});

// Manager-only: how much activity each rep has logged recently.
// Not enforced server-side beyond what RLS-equivalent scoping already
// does elsewhere — a non-manager calling this just sees their own row,
// since the underlying activity query is still rep-scoped for them.
reportsRouter.get('/team-activity', async (req, res) => {
  const days = Number(req.query.days) || 7;
  const since = new Date(Date.now() - days * 86400000);
  const isManager = req.rep!.role === 'manager';

  const activities = await prisma.activity.findMany({
    where: {
      occurredAt: { gte: since },
      ...(isManager ? {} : { repId: req.rep!.id }),
    },
    select: { repId: true, type: true, rep: { select: { name: true } } },
  });

  const byRep = new Map<string, { repName: string; calls: number; emails: number; visits: number }>();
  for (const a of activities) {
    const key = a.repId;
    if (!byRep.has(key)) byRep.set(key, { repName: a.rep?.name ?? 'Unknown', calls: 0, emails: 0, visits: 0 });
    const row = byRep.get(key)!;
    if (a.type === 'call') row.calls++;
    else if (a.type === 'email') row.emails++;
    else if (a.type === 'visit') row.visits++;
  }

  const rows = [...byRep.entries()]
    .map(([repId, r]) => ({ repId, ...r, total: r.calls + r.emails + r.visits }))
    .sort((a, b) => b.total - a.total);

  res.json({ days, rows });
});

// Company-wide (or rep-scoped) monthly invoiced trend, real data from
// synced DEAR orders — powers the Sales Data page. Optional ?region=
// filters to accounts in that region (or region group, e.g. multiple
// comma-separated values for "NSW/ACT").
reportsRouter.get('/monthly-trend', async (req, res) => {
  const isManager = req.rep!.role === 'manager';
  const regionParam = req.query.region as string | undefined;
  const regions = regionParam ? regionParam.split(',') : undefined;

  const accountWhere: any = {
    ...(isManager ? {} : { repId: req.rep!.id }),
    ...(regions ? { region: { in: regions } } : {}),
  };
  const accountIds = (await prisma.account.findMany({ where: accountWhere, select: { id: true } })).map(a => a.id);

  const quotes = await prisma.quote.findMany({
    where: { paid: true, accountId: { in: accountIds } },
    select: { sentAt: true, amount: true },
    orderBy: { sentAt: 'asc' },
  });

  const byMonth = new Map<string, number>();
  for (const q of quotes) {
    const key = `${q.sentAt.getFullYear()}-${String(q.sentAt.getMonth() + 1).padStart(2, '0')}`;
    byMonth.set(key, (byMonth.get(key) ?? 0) + q.amount);
  }

  const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const trend = [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, total]) => {
      const [year, month] = key.split('-');
      return { label: `${monthNames[Number(month) - 1]} ${year.slice(2)}`, total: Math.round(total * 100) / 100 };
    });

  const totalValue = quotes.reduce((s, q) => s + q.amount, 0);

  res.json({ trend, totalValue: Math.round(totalValue * 100) / 100, totalOrders: quotes.length });
});

// Every rep, for filter dropdowns (settings page, ledger rep filter).
reportsRouter.get('/reps', async (req, res) => {
  const reps = await prisma.rep.findMany({ select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } });
  res.json(reps);
});

// The single comprehensive payload behind the Sales Ledger page —
// covers everything the three source sheets did (Summary_Rhonda's
// quarterly budget tracker + unpaid quotes, Sales Overview's top
// accounts + mix, Marie's invoice-level trend + recent invoices),
// built from real synced DEAR data plus human-entered budget targets.
reportsRouter.get('/ledger', async (req, res) => {
  const isManager = req.rep!.role === 'manager';
  const regionParam = req.query.region as string | undefined;
  const regions = regionParam ? regionParam.split(',') : undefined;
  const requestedRepId = req.query.repId as string | undefined;
  const year = Number(req.query.year) || new Date().getFullYear();
  const period = (['calendar', 'alltime'].includes(req.query.period as string) ? req.query.period : 'fiscal') as 'calendar' | 'fiscal' | 'alltime';
  const window = getPeriodWindow(year, period);

  // Managers see every state and can filter to one rep; reps see their
  // assigned states (see salesScope).
  const scope = await salesScope(req, regions);
  const effectiveRepId = scope.repId ?? (isManager ? requestedRepId || undefined : undefined);

  const baseWhere: any = {
    ...(effectiveRepId ? { repId: effectiveRepId } : {}),
    ...(scope.regions ? { region: { in: scope.regions } } : {}),
    ...(scope.hidden.length ? { id: { notIn: scope.hidden } } : {}),
    misc: false, // marketing/warranty accounts don't count toward performance
  };
  // ?category=Pharmacy|Toy narrows the whole page to those customer
  // categories ("Uncategorized" = accounts with none set).
  const picked = typeof req.query.category === 'string' && req.query.category
    ? req.query.category.split('|').map(c => c.trim()).filter(Boolean)
    : [];
  const named = picked.filter(c => c !== 'Uncategorized');
  const withNone = picked.includes('Uncategorized');
  const accountWhere: any = {
    ...baseWhere,
    ...(picked.length
      ? { OR: [
          ...(named.length ? [{ category: { in: named } }] : []),
          ...(withNone ? [{ category: null }, { category: '' }] : []),
        ] }
      : {}),
  };
  const categoryParam = picked.length ? picked : null;
  // Every category in this rep/state scope, for the filter list.
  const categoryRows = await prisma.account.findMany({ where: baseWhere, select: { category: true }, distinct: ['category'] });
  const categories = [...new Set(categoryRows.map(r => (r.category && r.category.trim()) || 'Uncategorized'))]
    .sort((a, b) => (a === 'Uncategorized' ? 1 : b === 'Uncategorized' ? -1 : a.localeCompare(b)));
  const accounts = await prisma.account.findMany({
    where: accountWhere,
    select: { id: true, name: true, region: true, type: true, spend365: true, stage: true, category: true },
  });
  const accountIds = accounts.map(a => a.id);
  const accountById = new Map(accounts.map(a => [a.id, a]));

  const allQuotes = await prisma.quote.findMany({
    where: { accountId: { in: accountIds }, miscType: null }, // marketing/warranty orders never count toward performance
    orderBy: { sentAt: 'desc' },
  });
  // Sales by the team's definition: each tax invoice, on its own date, goods ex GST.
  const quoteSales = salesOf(allQuotes);
  const paidQuotes = [...quoteSales, ...((await creditSalesFor(accountIds)) as unknown as typeof quoteSales)];   // plus credit notes that are on no order
  // Marketing and warranty (orders with a misc type, and accounts marked misc) are part of the OVERALL sales figures: Total invoiced, the months and
  // the quarters, when the page covers the whole company (every state, no rep, no category picked). They never count as new business, new customers,
  // active accounts or orders, so they are kept apart from paidQuotes, which all of those use.
  const overall = !scope.regions && !effectiveRepId && !picked.length;
  const miscOrderSales = overall
    ? salesOf(await prisma.quote.findMany({
        where: { OR: [{ miscType: { not: null } }, { account: { misc: true } }], ...(scope.hidden.length ? { accountId: { notIn: scope.hidden } } : {}) },
        orderBy: { sentAt: 'desc' },
      }))
    : [];
  const miscSales = [...miscOrderSales, ...(overall ? ((await creditSalesMisc(scope.hidden)) as unknown as typeof miscOrderSales) : [])];
  const moneyQuotes = [...paidQuotes, ...miscSales];

  // ---- Monthly trend — bounded to the selected year/period window,
  // not all-time, so the chart actually changes when you change year. ----
  const byMonth = new Map<string, number>();
  for (const q of moneyQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end)) {
    const key = `${q.sentAt.getFullYear()}-${String(q.sentAt.getMonth() + 1).padStart(2, '0')}`;
    byMonth.set(key, (byMonth.get(key) ?? 0) + q.amount);
  }
  const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const monthlyTrend = [...byMonth.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, total]) => {
      const [y, m] = key.split('-');
      return { label: `${monthNames[Number(m) - 1]} ${y.slice(2)}`, total: Math.round(total * 100) / 100 };
    });

  // ---- Quarterly budget vs actual (fiscal quarters, this FY vs last) ----
  // A budget target's `year` is the FY start year: 2026 = FY 2026/27.
  const targets = effectiveRepId
    ? await prisma.budgetTarget.findMany({ where: { repId: effectiveRepId, year: { in: [year, year - 1] } } })
    : await prisma.budgetTarget.findMany({ where: { year: { in: [year, year - 1] } } });
  const budgetByQuarter = (y: number, q: number) =>
    targets.filter(t => t.year === y && t.quarter === q).reduce((s, t) => s + t.amount, 0);

  // First-ever order per account, by ORDER date, for "new business" detection.
  // Any real order counts (not drafts, quotes, voided or credited), whether or
  // not it has been invoiced or paid yet.
  const firstOrderByAccount = new Map<string, Date>();
  const realOrders = allQuotes.filter(q => isHistoryOrder(q) || !NOT_A_SALE.includes((q.fulfillmentStatus ?? '').toUpperCase()));
  for (const q of [...realOrders].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())) {
    if (!firstOrderByAccount.has(q.accountId)) firstOrderByAccount.set(q.accountId, q.sentAt);
  }

  const quarterMonths = [['Jul','Aug','Sep'],['Oct','Nov','Dec'],['Jan','Feb','Mar'],['Apr','May','Jun']];
  const quarters = [1, 2, 3, 4].map(qn => {
    // FY starts July of `year`. JS Date rolls month 12+ into the next year.
    const qStart = new Date(year, 6 + (qn - 1) * 3, 1);
    const qEnd = new Date(year, 6 + qn * 3, 1);
    const priorStart = new Date(year - 1, 6 + (qn - 1) * 3, 1);
    const priorEnd = new Date(year - 1, 6 + qn * 3, 1);

    const inQuarter = paidQuotes.filter(q => q.sentAt >= qStart && q.sentAt < qEnd);
    const inPriorQuarter = moneyQuotes.filter(q => q.sentAt >= priorStart && q.sentAt < priorEnd);
    const invoicedCurrent = moneyQuotes.filter(q => q.sentAt >= qStart && q.sentAt < qEnd).reduce((s, q) => s + q.amount, 0);   // new business below stays without marketing and warranty
    const invoicedPrior = inPriorQuarter.reduce((s, q) => s + q.amount, 0);
    const budget = budgetByQuarter(year, qn);

    const newAccountIds = new Set(
      [...firstOrderByAccount.entries()].filter(([, d]) => d >= qStart && d < qEnd).map(([id]) => id)
    );
    const newBusinessValue = inQuarter.filter(q => newAccountIds.has(q.accountId)).reduce((s, q) => s + q.amount, 0);

    return {
      quarter: `Q${qn}`,
      months: quarterMonths[qn - 1],
      budget: Math.round(budget * 100) / 100,
      pctToBudget: budget > 0 ? invoicedCurrent / budget : null,
      invoicedCurrent: Math.round(invoicedCurrent * 100) / 100,
      invoicedPrior: Math.round(invoicedPrior * 100) / 100,
      varianceDollar: Math.round((invoicedCurrent - invoicedPrior) * 100) / 100,
      variancePct: invoicedPrior > 0 ? (invoicedCurrent - invoicedPrior) / invoicedPrior : null,
      newBusinessCount: newAccountIds.size,
      newBusinessValue: Math.round(newBusinessValue * 100) / 100,
    };
  });

  // ---- Unpaid quotes to chase ----
  // Live DEAR orders only: spreadsheet history keeps its old unpaid flag
  // but isn't something anyone can chase.
  const unpaidQuotes = allQuotes
    .filter(q => isOwing(q))
    .map(q => ({
      id: q.id,               // links to the order page
      accountId: q.accountId, // links to the account page
      order: q.number,
      date: q.sentAt.toISOString().slice(0, 10),
      stockist: accountById.get(q.accountId)?.name ?? 'Unknown',
      amount: q.amount,
      due: q.amountDue ?? q.amount, // DEAR balance once synced: invoiced - paid - credited
      status: q.fulfillmentStatus ?? 'Awaiting payment',
    }));

  // ---- Top accounts, selected period vs prior period ----
  const topAccounts = accounts
    .map(a => {
      const acctQuotes = paidQuotes.filter(q => q.accountId === a.id);
      const fyCurrent = acctQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end).reduce((s, q) => s + q.amount, 0);
      const fyPrior = acctQuotes.filter(q => q.sentAt >= window.priorStart && q.sentAt < window.priorEnd).reduce((s, q) => s + q.amount, 0);
      return { accountId: a.id, customer: a.name, region: a.region, type: a.type, fyPrior: Math.round(fyPrior*100)/100, fyCurrent: Math.round(fyCurrent*100)/100 };
    })
    .filter(a => a.fyCurrent > 0 || a.fyPrior > 0)
    .sort((a, b) => b.fyCurrent - a.fyCurrent)
    .slice(0, 50);

  // ---- Mix: new vs existing in the selected period, and region mix
  // (stands in for the spreadsheet's business-category mix in one
  // remaining place; category itself is now tracked properly below) ----
  let newCount = 0, newValue = 0, existingCount = 0, existingValue = 0;
  for (const a of accounts) {
    const acctQuotesThisPeriod = paidQuotes.filter(q => q.accountId === a.id && q.sentAt >= window.start && q.sentAt < window.end);
    if (acctQuotesThisPeriod.length === 0) continue;
    const value = acctQuotesThisPeriod.reduce((s, q) => s + q.amount, 0);
    const firstOrder = firstOrderByAccount.get(a.id);
    if (firstOrder && firstOrder >= window.start) { newCount++; newValue += value; }
    else { existingCount++; existingValue += value; }
  }
  const typeBreakdown = [
    { type: `New in ${window.label}`, count: newCount, total: Math.round(newValue*100)/100 },
    { type: 'Existing', count: existingCount, total: Math.round(existingValue*100)/100 },
  ];

  const regionTotals = new Map<string, number>();
  for (const q of paidQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end)) {
    const region = accountById.get(q.accountId)?.region ?? 'Unknown';
    regionTotals.set(region, (regionTotals.get(region) ?? 0) + q.amount);
  }
  const regionBreakdown = [...regionTotals.entries()]
    .map(([region, total]) => ({ region, total: Math.round(total*100)/100 }))
    .sort((a, b) => b.total - a.total);

  // ---- Category breakdown — real data from DEAR's AdditionalAttribute1
  // field (e.g. "Gift and concept stores", "Toy", "Pharmacy"). Accounts
  // synced before this field was found show as "Uncategorized" until
  // backfill-region-and-category.ts has run for them. ----
  const categoryTotals = new Map<string, number>();
  for (const q of paidQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end)) {
    const category = (accountById.get(q.accountId) as any)?.category || 'Uncategorized';
    categoryTotals.set(category, (categoryTotals.get(category) ?? 0) + q.amount);
  }
  const categoryBreakdown = [...categoryTotals.entries()]
    .map(([category, total]) => ({ category, total: Math.round(total*100)/100 }))
    .sort((a, b) => b.total - a.total);

  // ---- SKU and brand breakdown — this FY, real line-item data ----
  const thisFyQuoteIds = [...new Set(paidQuotes.filter(q => !q.isCredit && q.sentAt >= window.start && q.sentAt < window.end).map(q => q.id))];
  const lines = thisFyQuoteIds.length
    ? await prisma.quoteLine.findMany({ where: { quoteId: { in: thisFyQuoteIds } } })
    : [];

  const skuTotals = new Map<string, { productName: string; quantity: number; total: number }>();
  const brandTotals = new Map<string, number>();
  for (const l of lines) {
    if (isChargeLine(l)) continue; // freight and card surcharge aren't goods
    const existing = skuTotals.get(l.sku) ?? { productName: l.productName, quantity: 0, total: 0 };
    existing.quantity += l.quantity;
    existing.total += l.lineTotal;
    skuTotals.set(l.sku, existing);
    const brand = l.brand || 'Unbranded';
    brandTotals.set(brand, (brandTotals.get(brand) ?? 0) + l.lineTotal);
  }
  const skuBreakdown = [...skuTotals.entries()]
    .map(([sku, v]) => ({ sku, productName: v.productName, quantity: v.quantity, total: Math.round(v.total*100)/100 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 50);
  const brandBreakdown = [...brandTotals.entries()]
    .map(([brand, total]) => ({ brand, total: Math.round(total*100)/100 }))
    .sort((a, b) => b.total - a.total);

  // ---- Recent invoices (most recent 100): the tax invoices behind the sales
  // figures, each with its goods value ex GST. ----
  const recentInvoices = [...paidQuotes]
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
    .slice(0, 100)
    .map(q => ({
      id: q.id,                                  // links to the order page
      key: `${q.id}:${q.invoiceNumber ?? ''}`,   // one order can have several invoices
      accountId: q.accountId,
      invoice: q.invoiceNumber ?? q.number,
      date: q.sentAt.toISOString().slice(0, 10),
      customer: accountById.get(q.accountId)?.name ?? 'Unknown',
      region: accountById.get(q.accountId)?.region ?? 'Unknown',
      amount: Math.round(q.amount * 100) / 100,
      paid: q.invoicePaid ?? q.paid,
      history: isHistory(q),
    }));

  // Stat cards now respect the same selected window as everything
  // else on the page — a real "Total invoiced" for whatever
  // region/rep/period is picked, not an unconditional all-time sum
  // regardless of filters. Pick period=alltime to genuinely see
  // everything to date.
  const windowedQuotes = paidQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end);
  const accountsWithActivity = new Set(windowedQuotes.filter(q => !q.isCredit).map(q => q.accountId)).size;

  res.json({
    totalValue: Math.round(moneyQuotes.filter(q => q.sentAt >= window.start && q.sentAt < window.end).reduce((s, q) => s + q.amount, 0) * 100) / 100,
    // What Total invoiced includes for marketing and warranty (null when the page is not the whole company).
    misc: overall ? (['warranty', 'marketing', 'account'] as const).map(kind => {
      const rows = miscSales.filter(q => { const t = (q as { miscType?: string | null }).miscType; return q.sentAt >= window.start && q.sentAt < window.end && (t === 'warranty' || t === 'marketing' ? t : 'account') === kind; });
      return { kind, value: Math.round(rows.reduce((s, q) => s + q.amount, 0) * 100) / 100, orders: new Set(rows.filter(q => !q.isCredit).map(q => q.number)).size };
    }) : null,
    totalOrders: new Set(windowedQuotes.filter(q => !q.isCredit).map(q => q.number)).size,
    accountsWithActivity,
    newCustomerCount: newCount,
    myRegions: scope.myRegions,
    newCustomerValue: Math.round(newValue * 100) / 100,
    period,
    periodLabel: window.label,
    priorPeriodLabel: window.priorLabel,
    monthlyTrend,
    quarters,
    unpaidQuotes,
    topAccounts,
    typeBreakdown,
    regionBreakdown,
    categoryBreakdown,
    categories,
    category: categoryParam,
    skuBreakdown,
    brandBreakdown,
    recentInvoices,
    accountsTracked: accounts.length,
  });
});