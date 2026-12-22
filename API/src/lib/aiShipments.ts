// What the Assistant can say about where an order is: the carrier and tracking number DEAR holds.
// DEAR keeps shipments in two places on an order: inside each fulfilment (with the date it shipped) and in one flat list.
// The order page shows the fulfilment ones, and the flat list only when there are no fulfilments. Here both are read and a tracking number is shown once.
// Pure, so it can be tested with made-up orders.

export type ShipmentOut = { fulfilment: string | null; shippedOn: string | null; carrier: string | null; trackingNumber: string | null; trackingUrl: string | null };

const text = (v: unknown, max = 200): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
// Only a web link is passed on, so an odd value in DEAR never reaches the chat as something clickable.
const link = (v: unknown): string | null => {
  const s = text(v, 500);
  return s && /^https?:\/\//i.test(s) ? s : null;
};
const day = (v: unknown): string | null => {
  const s = text(v, 40);
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

export function shipmentsFor(fulfilments: unknown, flat: unknown): ShipmentOut[] {
  const out: ShipmentOut[] = [];
  const seen = new Set<string>();
  const add = (s: any, fulfilment: string | null, shippedOn: string | null) => {
    if (!s || typeof s !== 'object') return;
    const trackingNumber = text(s.trackingNumber, 100);
    const carrier = text(s.carrier, 100);
    const key = trackingNumber ? `t:${trackingNumber.toUpperCase()}` : `${fulfilment ?? ''}|${carrier ?? ''}|${day(s.date) ?? shippedOn ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ fulfilment, shippedOn: day(s.date) ?? shippedOn, carrier, trackingNumber, trackingUrl: link(s.trackingUrl) });
  };
  for (const f of Array.isArray(fulfilments) ? fulfilments : []) {
    for (const s of Array.isArray(f?.shipments) ? f.shipments : []) add(s, text(f?.number, 60), day(f?.shippedAt));
  }
  for (const s of Array.isArray(flat) ? flat : []) add(s, null, null);
  return out.slice(0, 20);
}
