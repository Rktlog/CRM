// What the Accounts list needs besides the accounts themselves: each account's status, former names, council and whether it has old
// orders, and the rep names. None of it depends on who is asking, so it is read once and shared by every request for a short time.
// Before, every list load asked the database for it again, one step after the accounts, which was most of the wait (each trip to
// the database costs about 0.2 s). Any change made through this API (a POST, PATCH or DELETE) clears it at once, so a rep who logs
// a call or edits an account sees the result straight away. Changes made outside this API (the DEAR sync) show within the time below.
import type { Request, Response, NextFunction } from 'express';
import { prisma } from './prisma';
import { councilReady } from './council';

export const LIST_CACHE_MS = 30_000;

export type ListLookups = {
  status: Map<string, string>;
  aliases: Map<string, string[]>;
  council: Map<string, { council: string | null; postcode: string | null }>;
  history: Set<string>;
  repName: Map<string, string>;
};

async function load(): Promise<ListLookups> {
  const [statusRows, aliasRows, councilRows, historyRows, reps] = await Promise.all([
    prisma.$queryRaw<{ account_id: string; status: string }[]>`select account_id::text as account_id, status from crm.account_status`,
    // Both tables below may not exist yet (account-merges.sql, council.sql): then there is simply nothing to show, as before.
    prisma.$queryRaw<{ account_id: string; aliases: string[] }[]>`
      select account_id::text as account_id, array_agg(alias order by alias) as aliases from crm.account_aliases group by 1`.catch(() => []),
    councilReady().then(ok => ok
      ? prisma.$queryRaw<{ id: string; postcode: string | null; council: string | null }[]>`
          select id::text as id, postcode, council from crm.accounts where council is not null or postcode is not null`.catch(() => [])
      : []),
    prisma.$queryRaw<{ account_id: string }[]>`select distinct account_id::text as account_id from crm.quotes where source = 'rhino-history'`,
    prisma.rep.findMany({ select: { id: true, name: true } }),
  ]);
  return {
    status: new Map(statusRows.map(r => [r.account_id, r.status])),
    aliases: new Map(aliasRows.map(r => [r.account_id, r.aliases])),
    council: new Map(councilRows.map(r => [r.id, { council: r.council, postcode: r.postcode }])),
    history: new Set(historyRows.map(r => r.account_id)),
    repName: new Map(reps.map(r => [r.id, r.name])),
  };
}

let held: { at: number; data: Promise<ListLookups> } | null = null;
let version = 0;   // goes up on every clear, so a read that started before a change is not kept

/** The lookups, from memory when they are fresh. Requests arriving together share one read. */
export function listLookups(now = Date.now()): Promise<ListLookups> {
  if (held && now - held.at < LIST_CACHE_MS) return held.data;
  const mine = version;
  const data = load();
  const entry = { at: now, data };
  held = entry;
  data.catch(() => { if (held === entry) held = null; });   // a failed read is not kept
  data.then(() => { if (version !== mine && held === entry) held = null; }, () => {});
  return data;
}

export function clearListLookups() { version++; held = null; }

/** Clears the lookups after any request that may change data. Put before the routes. */
export function clearListOnWrite() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') res.on('finish', clearListLookups);
    next();
  };
}

type AccountRow = { id: string; type?: string | null; repId?: string | null };
/** One account as the list shows it. Matches what the list has always answered. */
export function shapeAccount<A extends AccountRow>(a: A, l: ListLookups) {
  return {
    ...a,
    council: l.council.get(a.id)?.council ?? null,
    postcode: l.council.get(a.id)?.postcode ?? null,
    repName: (a.repId ? l.repName.get(a.repId) : undefined) ?? null,
    hasHistoricalOrders: l.history.has(a.id),
    formerNames: l.aliases.get(a.id) ?? [],
    status: a.type === 'cold_lead' ? 'Cold lead' : (l.status.get(a.id) ?? 'Prospect'),   // the status view knows nothing about cold leads
  };
}
