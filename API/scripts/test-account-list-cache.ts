// Checks the Accounts list's shared lookups: shaped the same as before, read once and shared, cleared by any change. Made-up data, fake database.
import express from 'express';
import type { AddressInfo } from 'node:net';
import { prisma } from '../src/lib/prisma';
import { listLookups, clearListLookups, clearListOnWrite, shapeAccount, LIST_CACHE_MS } from '../src/lib/accountListCache';
let pass = 0, fail = 0;
const ok = (n: string, c: boolean, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${c ? '' : '  ' + d}`); };

let calls = 0, statusOf = 'Active', failNext = false;
(prisma as any).$queryRaw = async (s: TemplateStringsArray) => {
  const q = s.join('?'); calls++;
  if (failNext && /account_status/.test(q)) throw new Error('database down');
  if (/information_schema/.test(q)) return [{ n: 2 }];
  if (/account_status/.test(q)) return [{ account_id: 'a1', status: statusOf }, { account_id: 'a2', status: 'Inactive' }];
  if (/account_aliases/.test(q)) return [{ account_id: 'a1', aliases: ['Old Name', 'Older Name'] }];
  if (/council/.test(q)) return [{ id: 'a1', postcode: '3173', council: 'Greater Dandenong' }];
  if (/rhino-history/.test(q)) return [{ account_id: 'a2' }];
  return [];
};
(prisma as any).rep = { findMany: async () => { calls++; return [{ id: 'r1', name: 'Sam Rep' }]; } };

async function main() {
  const l = await listLookups(1000);
  const one = shapeAccount({ id: 'a1', type: 'customer', repId: 'r1', name: 'Olive Kids' }, l);
  ok('shaped like the old list: rep, council, status, former names', one.repName === 'Sam Rep' && one.council === 'Greater Dandenong' && one.postcode === '3173' && one.status === 'Active' && one.formerNames.length === 2 && one.hasHistoricalOrders === false);
  const two = shapeAccount({ id: 'a2', type: 'customer', repId: null }, l);
  ok('no rep, no council: nulls and empty list', two.repName === null && two.council === null && two.formerNames.length === 0 && two.hasHistoricalOrders === true && two.status === 'Inactive');
  ok('an account the status view does not know is a Prospect', shapeAccount({ id: 'zz', type: 'customer' }, l).status === 'Prospect');
  ok('a cold lead is a Cold lead', shapeAccount({ id: 'a1', type: 'cold_lead' }, l).status === 'Cold lead');

  const before = calls;
  await listLookups(1000 + LIST_CACHE_MS - 1);
  ok('a second load inside the time makes no database calls', calls === before, `${calls - before} calls`);
  clearListLookups(); calls = 0;
  await Promise.all([listLookups(5000), listLookups(5001), listLookups(5002)]);
  ok('requests arriving together share one read (5 database calls, not 15)', calls === 5, String(calls));
  ok('after the time is up it reads again', await (async () => { calls = 0; await listLookups(5000 + LIST_CACHE_MS + 1); return calls === 5; })(), String(calls));

  // A change through the API clears it.
  statusOf = 'Active'; clearListLookups(); await listLookups(9000);
  const app = express(); app.use(clearListOnWrite());
  app.get('/x', (_q, r) => { r.json({}); }); app.post('/x', (_q, r) => { r.json({}); }); app.patch('/bad', (_q, r) => { r.status(400).json({}); });
  const server = app.listen(0); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const fresh = async () => { calls = 0; await listLookups(9001); return calls === 0; };   // true = still held
  await fetch(`${base}/x`); await new Promise(r => setTimeout(r, 20));
  ok('a GET does not clear it', await fresh());
  statusOf = 'Inactive';
  await fetch(`${base}/x`, { method: 'POST' }); await new Promise(r => setTimeout(r, 20));
  const after = await listLookups(9002);
  ok('a POST clears it, so the next list shows the change', after.status.get('a1') === 'Inactive');
  await listLookups(9003); calls = 0;
  await fetch(`${base}/bad`, { method: 'PATCH' }); await new Promise(r => setTimeout(r, 20));
  await listLookups(9004);
  ok('even a refused change clears it (safe side)', calls > 0, String(calls));
  server.close();

  // A failed read is not kept.
  clearListLookups(); statusOf = 'Active'; failNext = true;
  let threw = false; try { await listLookups(20000); } catch { threw = true; }
  failNext = false; await new Promise(r => setTimeout(r, 5));
  ok('a failed read throws and is not remembered', threw && (await listLookups(20001)).status.get('a1') === 'Active');

  // A read that started before a change is not kept as fresh.
  clearListLookups(); statusOf = 'Active';
  const slow = listLookups(30000); clearListLookups(); statusOf = 'Inactive'; await slow; await new Promise(r => setTimeout(r, 5));
  ok('a read that was running when a change happened is dropped', (await listLookups(30001)).status.get('a1') === 'Inactive');

  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
main();
