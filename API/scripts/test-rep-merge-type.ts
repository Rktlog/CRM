// Checks who may merge accounts and change an account's type: managers and reps (reps only inside their own states); archive, delete and state stay with managers.
// Made-up accounts and a fake database.
import express from 'express';
import type { AddressInfo } from 'node:net';
import { prisma } from '../src/lib/prisma';
import { accountsRouter } from '../src/routes/accounts';
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + d}`); };

const A = '11111111-1111-4111-8111-111111111111';   // NSW / ACT
const B = '22222222-2222-4222-8222-222222222222';   // NSW / ACT
const C = '33333333-3333-4333-8333-333333333333';   // VIC
const H = '44444444-4444-4444-8444-444444444444';   // NSW / ACT but hidden from this rep
const accounts: Record<string, any> = {
  [A]: { id: A, name: 'Olive Kids', region: 'NSW / ACT', type: 'prospect' }, [B]: { id: B, name: 'Olive and Fern', region: 'NSW / ACT', type: 'customer' },
  [C]: { id: C, name: 'Harbour Kids', region: 'VIC', type: 'prospect' }, [H]: { id: H, name: 'Hidden Shop', region: 'NSW / ACT', type: 'prospect' },
};
let merged = 0, updated: any = null;
const p = prisma as any;
p.account = {
  findUnique: async ({ where }: any) => accounts[where.id] ?? null,
  findMany: async ({ where }: any) => (where.id.in as string[]).map(i => accounts[i]).filter(Boolean),
  update: async ({ where, data }: any) => { updated = { id: where.id, ...data }; return { ...accounts[where.id], ...data }; },
};
p.repRegion = { findMany: async () => [{ region: 'NSW / ACT' }] };
p.$queryRaw = async (s: TemplateStringsArray) => /rep_account_exclusions/.test(s.join('?')) ? [{ account_id: H }] : [];
p.$queryRawUnsafe = async () => [];   // the merge rules find nothing here: reaching them (any answer but 403) is what these checks need
p.$transaction = async () => { merged++; return { moved: 1 }; };

async function call(role: 'rep' | 'manager', method: string, path: string, body?: any) {
  const app = express(); app.use(express.json());
  app.use((req: any, _r, next) => { req.rep = { id: '99999999-9999-4999-8999-999999999999', role }; next(); });
  app.use('/accounts', accountsRouter);
  const server = app.listen(0); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const r = await fetch(base + '/accounts' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000) });
    return r.status;
  } catch { return 0; } finally { server.close(); }
}

async function main() {
  merged = 0;
  ok('rep: merge two accounts in their own states', await call('rep', 'POST', `/${A}/merge`, { fromId: B }) === 200 && merged === 1);
  merged = 0;
  ok('rep: cannot merge in an account from another state', await call('rep', 'POST', `/${A}/merge`, { fromId: C }) === 403 && merged === 0);
  ok('rep: cannot keep an account from another state', await call('rep', 'POST', `/${C}/merge`, { fromId: A }) === 403 && merged === 0);
  ok('rep: cannot merge an account hidden from them', await call('rep', 'POST', `/${A}/merge`, { fromId: H }) === 403 && merged === 0);
  ok('rep: no duplicate picked is refused', await call('rep', 'POST', `/${A}/merge`, {}) === 400 && merged === 0);
  ok('rep: the merge preview is checked the same way', await call('rep', 'GET', `/${A}/merge-check?from=${C}`) === 403);
  ok('rep: the merge preview works inside their states', (await call('rep', 'GET', `/${A}/merge-check?from=${B}`)) !== 403);
  merged = 0;
  ok('manager: can merge any two accounts', await call('manager', 'POST', `/${A}/merge`, { fromId: C }) === 200 && merged === 1);

  updated = null;
  ok('rep: change the type of an account in their states', await call('rep', 'PATCH', `/${A}/type`, { type: 'lead' }) === 200 && updated?.type === 'lead');
  updated = null;
  ok('rep: cannot change the type of an account in another state', await call('rep', 'PATCH', `/${C}/type`, { type: 'lead' }) === 403 && updated === null);
  ok('rep: cannot change the type of a hidden account', await call('rep', 'PATCH', `/${H}/type`, { type: 'lead' }) === 403);
  ok('a type that does not exist is refused', await call('rep', 'PATCH', `/${A}/type`, { type: 'vip' }) === 400);
  updated = null;
  ok('manager: can change any account type', await call('manager', 'PATCH', `/${C}/type`, { type: 'customer' }) === 200 && updated?.type === 'customer');

  ok('rep: still cannot archive', await call('rep', 'PATCH', `/${A}/archive`, { archived: true }) === 403);
  ok('rep: still cannot delete', await call('rep', 'DELETE', `/${A}`) === 403);
  ok('rep: still cannot change the state', await call('rep', 'PATCH', `/${A}/region`, { region: 'VIC' }) === 403);

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
main();
