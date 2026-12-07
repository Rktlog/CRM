// Run from the API folder:  npx tsx scripts/test-old-dear-credit-note.ts   (checks the command line only; touches no database)
import assert from 'node:assert/strict';
import { parseArgs } from './add-old-dear-credit-note';

let n = 0;
const ok = (name: string, fn: () => void) => { fn(); n++; console.log('ok  ' + name); };
const base = ['--number', 'cr00123', '--day', '2024-03-15', '--goods', '100', '--customer', 'Test Shop'];

ok('a complete command line gives the note, numbers rounded, GST worked out', () => {
  const { note, problems } = parseArgs(base);
  assert.deepEqual(problems, []);
  assert.deepEqual(note, { number: 'CR00123', day: '2024-03-15', goods: 100, tax: 10, total: 110, customer: 'Test Shop',
    memo: 'Added by hand from the old DEAR account: the credit note sync cannot read it.', apply: false });
});
ok('--apply is read', () => assert.equal(parseArgs([...base, '--apply']).note?.apply, true));
ok('tax and total can be given', () => {
  const { note } = parseArgs([...base, '--tax', '9.99', '--total', '109.99']);
  assert.equal(note?.tax, 9.99); assert.equal(note?.total, 109.99);
});
ok('missing values are all reported, and no note is returned', () => {
  const { note, problems } = parseArgs(['--apply']);
  assert.equal(note, undefined);
  assert.equal(problems.length, 4);
});
ok('a bad number, date or amount is refused', () => {
  assert.ok(parseArgs(['--number', 'INV123', '--day', '2024-03-15', '--goods', '100', '--customer', 'X']).problems.some(p => p.startsWith('--number')));
  assert.ok(parseArgs(['--number', 'CR1', '--day', '15/03/2024', '--goods', '100', '--customer', 'X']).problems.some(p => p.startsWith('--day')));
  assert.ok(parseArgs(['--number', 'CR1', '--day', '2024-03-15', '--goods', '-5', '--customer', 'X']).problems.some(p => p.startsWith('--goods')));
});
ok('a flag with no value after it counts as missing', () => {
  assert.ok(parseArgs(['--number', 'CR1', '--day', '2024-03-15', '--goods', '--customer', 'X']).problems.some(p => p.startsWith('--goods')));
});
console.log(`${n} checks passed`);
