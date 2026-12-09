import { useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Product } from '../lib/tradeshow';

// Product pictures for the trade show order page. A picture loads only when it scrolls into view, and a product with no picture (or one that will not load)
// shows a plain box with its first letters, so a row never jumps or breaks.
export function Thumb({ src, name, size = 44, onOpen }: { src: string | null | undefined; name: string; size?: number | 'fill'; onOpen?: () => void }) {
  const [bad, setBad] = useState(false);
  const px = size === 'fill' ? 48 : size;
  const box = { width: size === 'fill' ? '100%' : size, height: size === 'fill' ? '100%' : size, borderRadius: 6, border: '1px solid var(--line)', background: '#fff', flex: '0 0 auto', overflow: 'hidden', display: 'grid', placeItems: 'center', padding: 0, cursor: src && !bad && onOpen ? 'zoom-in' : 'default' } as const;
  const inner = src && !bad
    ? <img src={src} alt={name} loading="lazy" decoding="async" onError={() => setBad(true)} style={{ width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center', display: 'block' }} />
    : <span aria-hidden="true" style={{ fontSize: px > 40 ? 14 : 11, color: 'var(--muted)' }}>{name.replace(/[^A-Za-z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')}</span>;
  // a span, not a button, because it sits inside rows that are buttons themselves
  return src && !bad && onOpen
    ? <span role="button" tabIndex={0} aria-label={`Show a bigger picture of ${name}`} style={box} onClick={e => { e.stopPropagation(); onOpen(); }} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onOpen(); } }}>{inner}</span>
    : <span style={box}>{inner}</span>;
}

const money = (n: number) => `$${n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** One product, big, with its price and stock, and a button to add it. */
export function PicLightbox({ p, onClose, onAdd }: { p: Pick<Product, 'sku' | 'name' | 'brand' | 'price' | 'free' | 'image' | 'increment'> & Partial<Pick<Product, 'retail' | 'available' | 'pending' | 'incoming' | 'eta'>>; onClose: () => void; onAdd?: () => void }) {
  const [bad, setBad] = useState(false);
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-label={p.name} onClick={e => e.stopPropagation()} style={{ maxWidth: 720, width: '94vw' }}>
        {p.image && !bad ? <img src={p.image} alt={p.name} onError={() => setBad(true)} style={{ maxWidth: '100%', maxHeight: '65vh', display: 'block', margin: '0 auto', borderRadius: 6 }} /> : <div className="acct-region" style={{ textAlign: 'center', padding: 30 }}>No picture for this product</div>}
        <div style={{ marginTop: 8 }}><b>{p.name}</b><div className="acct-region">{p.sku}{p.brand ? ` · ${p.brand}` : ''}{p.increment && p.increment > 1 ? ` · packs of ${p.increment}` : ''}</div>
          <div style={{ marginTop: 6, maxWidth: 360 }}><Facts p={{ ...p, available: p.available ?? p.free, pending: p.pending ?? 0, incoming: p.incoming ?? null, eta: p.eta ?? null }} /></div></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          {onAdd && <button type="button" className="btn" disabled={p.price === null} onClick={() => { onAdd(); onClose(); }}>Add to order</button>}
          <button type="button" className="btn secondary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>, document.body);
}

/** Prices on show, stock tucked away. Wholesale and retail are all that shows at a glance, so someone looking over the rep's shoulder does not see stock; "Stock details" opens the rest. */
export function Facts({ p, compact = false }: { p: Pick<Product, 'price' | 'free' | 'available' | 'pending' | 'incoming' | 'eta'> & { retail?: number | null }; compact?: boolean }) {
  const row = (label: string, value: ReactNode) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span className="acct-region">{label}</span><span style={{ textAlign: 'right' }}>{value}</span></div>;
  const next = p.incoming ? `${p.incoming.qty} on ${p.incoming.date ?? 'a date not set yet'}${p.incoming.po ? ` (${p.incoming.po})` : ''}` : p.eta ? `ETA ${p.eta}` : 'None due';
  return (
    <div style={{ display: 'grid', gap: 2, fontSize: compact ? 12.5 : 13.5 }}>
      {row('Wholesale', p.price === null ? <span style={{ color: 'var(--rust)' }}>no price</span> : <b>{money(p.price)}</b>)}
      {row('Retail', p.retail == null ? <span className="acct-region">not set</span> : money(p.retail))}
      <details style={{ marginTop: 2 }}>
        <summary style={{ cursor: 'pointer', fontSize: compact ? 12 : 13 }} className="acct-region">Stock details</summary>
        <div style={{ display: 'grid', gap: 2, marginTop: 4 }}>
          {row('In hand', Math.max(p.available, 0))}
          {p.pending > 0 && row('Already on orders', p.pending)}
          {row('Free to sell', <span style={{ color: p.free > 0 ? 'var(--teal)' : 'var(--rust)' }}>{Math.max(p.free, 0)}</span>)}
          {row('Next stock in', next)}
        </div>
      </details>
    </div>
  );
}
