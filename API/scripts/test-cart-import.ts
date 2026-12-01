// Tests for POST /cart-import: the key check, the CORS rule (Cin7's site only), and reading Cin7's export.
// No database and no internet: saving is replaced by a stand-in that only reads the CSV. All names and emails are made up.
// Run:  npx tsx scripts/test-cart-import.ts
import express from 'express';
import cors from 'cors';
import type { AddressInfo } from 'node:net';
import { createCartImportRouter, CIN7_ORIGIN, keyMatches } from '../src/routes/cartImport';
import { cartLinesFromCsv } from '../src/lib/cartCsv';

let pass = 0, fail = 0;
const ok = (name: string, cond: unknown, extra = '') => { if (cond) { pass++; console.log('PASS  ' + name); } else { fail++; console.log('FAIL  ' + name + (extra ? '  ' + extra : '')); } };

// The same header and quirks as Cin7's real export: an inch mark left unquoted mid-field, a quoted field with a comma.
const CSV = [
  'AbandonedDateTime,Product,Quantity,Price,Total,Contact,Email',
  '2026/11/30 12:49,Bunny Plush - 23 cm - 9",2,19.95,39.90,Example Toys,Buyer@Example.com',
  '2026/11/30 12:49,"Wooden Blocks, Set of 10",1,24.00,24.00,Example Toys,buyer@example.com',
  '2026/11/29 17:13,Paper Garland,4,8.50,34.00,Sample Gifts,hello@sample.test',
  '2026/11/29 17:13,,1,1,1,Sample Gifts,hello@sample.test',   // no product: skipped
].join('\r\n');

// ---- reading the CSV ----
const read = cartLinesFromCsv('﻿' + CSV);
ok('reads 3 lines and skips 1', !('error' in read) && read.data.length === 3 && read.skipped === 1, JSON.stringify(read));
if (!('error' in read)) {
  ok('keeps the unquoted inch mark', read.data[0].productName === 'Bunny Plush - 23 cm - 9"', read.data[0].productName);
  ok('keeps the comma inside quotes', read.data[1].productName === 'Wooden Blocks, Set of 10');
  ok('lower-cases the email', read.data[0].email === 'buyer@example.com');
  // 30 Nov 2026 12:49 in Melbourne is daylight-saving time (UTC+11), so 01:49 UTC.
  ok('converts Melbourne time to UTC', read.data[0].abandonedAt.toISOString() === '2026-11-30T01:49:00.000Z', read.data[0].abandonedAt.toISOString());
}
const wrong = cartLinesFromCsv('Date,Customer\n2026/11/30 12:49,Someone');
ok('refuses a file that is not the export', 'error' in wrong && /Missing/.test(wrong.error));

// ---- the key ----
ok('right key matches', keyMatches('k-123', 'k-123'));
ok('wrong key does not match', !keyMatches('k-124', 'k-123'));
ok('empty key does not match', !keyMatches('', 'k-123'));
ok('no key set: nothing matches', !keyMatches('anything', undefined));

// ---- the route, mounted as in index.ts: before the app-wide CORS rule ----
async function main() {
  let saved = 0;
  const KEY = 'made-up-test-key';
  const app = express();
  app.use('/cart-import', createCartImportRouter({
    key: () => KEY,
    save: async csv => { const r = cartLinesFromCsv(csv); if ('error' in r) return r; saved++; return { linesInFile: r.data.length, newLines: r.data.length, alreadyHad: 0, skipped: r.skipped }; },
  }));
  app.use(cors({ origin: ['http://localhost:5173'], credentials: true }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cart-import`;
  try {
    const pre = await fetch(base, { method: 'OPTIONS', headers: { Origin: CIN7_ORIGIN, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-cart-import-key' } });
    ok('preflight from Cin7 is allowed', pre.headers.get('access-control-allow-origin') === CIN7_ORIGIN && /x-cart-import-key/i.test(pre.headers.get('access-control-allow-headers') ?? ''), `${pre.status} ${pre.headers.get('access-control-allow-origin')}`);
    ok('no cookies allowed', pre.headers.get('access-control-allow-credentials') !== 'true');

    const other = await fetch(base, { method: 'OPTIONS', headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } });
    ok('preflight from another site is not allowed', other.headers.get('access-control-allow-origin') !== 'https://evil.example', String(other.headers.get('access-control-allow-origin')));

    const noKey = await fetch(base, { method: 'POST', headers: { Origin: CIN7_ORIGIN, 'Content-Type': 'text/csv' }, body: CSV });
    ok('no key: 401', noKey.status === 401, String(noKey.status));
    const badKey = await fetch(base, { method: 'POST', headers: { Origin: CIN7_ORIGIN, 'Content-Type': 'text/csv', 'X-Cart-Import-Key': 'nope' }, body: CSV });
    ok('wrong key: 401', badKey.status === 401, String(badKey.status));
    ok('nothing saved without the key', saved === 0);

    const good = await fetch(base, { method: 'POST', headers: { Origin: CIN7_ORIGIN, 'Content-Type': 'text/csv', 'X-Cart-Import-Key': KEY }, body: CSV });
    const body = await good.json();
    ok('right key: 200 with the counts', good.status === 200 && body.linesInFile === 3 && body.skipped === 1, `${good.status} ${JSON.stringify(body)}`);
    ok('answer readable by Cin7 page', good.headers.get('access-control-allow-origin') === CIN7_ORIGIN);

    const bad = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'text/csv', 'X-Cart-Import-Key': KEY }, body: 'not,a,cart\n1,2,3' });
    ok('wrong file: 400', bad.status === 400, String(bad.status));

    // A wrong key is refused before the body is read, even for a big file.
    const bigBad = await fetch(base, { method: 'POST', headers: { Origin: CIN7_ORIGIN, 'Content-Type': 'text/csv', 'X-Cart-Import-Key': 'nope' }, body: 'x'.repeat(25 * 1024 * 1024) });
    ok('wrong key with a 25 MB body: 401, not 413', bigBad.status === 401, String(bigBad.status));
    ok('nothing saved by the big wrong-key post', saved === 1);

    // A save that fails answers 500 instead of leaving the request hanging.
    const app3 = express();
    app3.use('/cart-import', createCartImportRouter({ key: () => KEY, save: async () => { throw new Error('database down'); } }));
    const s3 = app3.listen(0);
    const origErr = console.error; console.error = () => {};
    const r3 = await fetch(`http://127.0.0.1:${(s3.address() as AddressInfo).port}/cart-import`, { method: 'POST', headers: { 'X-Cart-Import-Key': KEY }, body: CSV, signal: AbortSignal.timeout(5000) }).catch(() => null);
    console.error = origErr;
    ok('save throws: 500 with a plain message', r3?.status === 500 && /Try again/.test((await r3.json()).error), String(r3?.status));
    s3.close();

    // With no key set on the API, the route says so rather than accepting anything.
    const app2 = express();
    app2.use('/cart-import', createCartImportRouter({ key: () => undefined, save: async () => ({ error: 'should not run' }) }));
    const s2 = app2.listen(0);
    const r2 = await fetch(`http://127.0.0.1:${(s2.address() as AddressInfo).port}/cart-import`, { method: 'POST', headers: { 'X-Cart-Import-Key': 'x' }, body: CSV });
    ok('no key on the API: 503', r2.status === 503, String(r2.status));
    s2.close();
  } finally {
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main();
