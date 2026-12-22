// Tests what the Assistant is told about tracking, with made-up orders. No database, no internet.
// Run:  npx tsx scripts/test-ai-shipments.ts
import { shipmentsFor } from '../src/lib/aiShipments';

let pass = 0, fail = 0;
const ok = (n: string, c: unknown) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n); } };

const fulfilments = [
  { number: 'SO-F-1', shippedAt: '2026-12-10T00:00:00Z', shipments: [{ date: null, carrier: 'Example Couriers', trackingNumber: 'TRK000111', trackingUrl: 'https://track.example.com/TRK000111' }] },
  { number: 'SO-F-2', shippedAt: '2026-12-12T00:00:00Z', shipments: [{ date: '2026-12-13T00:00:00Z', carrier: 'Example Post', trackingNumber: 'TRK000222', trackingUrl: 'javascript:alert(1)' }] },
];
const a = shipmentsFor(fulfilments, []);
ok('a tracking number inside a fulfilment is passed on, with carrier, link and the fulfilment', a.length === 2 && a[0].trackingNumber === 'TRK000111' && a[0].carrier === 'Example Couriers' && a[0].trackingUrl === 'https://track.example.com/TRK000111' && a[0].fulfilment === 'SO-F-1');
ok('the ship date comes from the shipment, or from the fulfilment when the shipment has none', a[0].shippedOn === '2026-12-10' && a[1].shippedOn === '2026-12-13');
ok('a link that is not a web link is dropped', a[1].trackingUrl === null && a[1].trackingNumber === 'TRK000222');
const b = shipmentsFor([], [{ date: '2026-11-02', carrier: 'Example Couriers', trackingNumber: 'TRK000333', trackingUrl: null }]);
ok('with no fulfilments, the flat list is used', b.length === 1 && b[0].trackingNumber === 'TRK000333' && b[0].fulfilment === null && b[0].shippedOn === '2026-11-02');
const c = shipmentsFor(fulfilments, [{ carrier: 'Example Couriers', trackingNumber: 'trk000111' }, { carrier: 'Other', trackingNumber: 'TRK000999' }]);
ok('the same tracking number in both places is shown once, whatever the capitals', c.length === 3 && c.filter(x => x.trackingNumber?.toUpperCase() === 'TRK000111').length === 1);
ok('nothing from DEAR gives an empty list', shipmentsFor(null, undefined).length === 0 && shipmentsFor([], []).length === 0 && shipmentsFor('x', 5).length === 0);
ok('junk rows do not break it', shipmentsFor([null, { shipments: 'no' }, { shipments: [null, 7] }], [null, 'x']).length === 0);
ok('a shipment with no tracking number is kept, with the carrier', shipmentsFor([], [{ carrier: 'Example Couriers', date: '2026-11-02' }])[0].trackingNumber === null);
ok('a very long value is cut', (shipmentsFor([], [{ trackingNumber: 'X'.repeat(500) }])[0].trackingNumber ?? '').length === 100);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
