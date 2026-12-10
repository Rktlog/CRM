import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Product } from '../lib/tradeshow';
import ProductStatusPill from './ProductStatusPill';
import { directImageUrl } from '../lib/productImage';

// Product pictures for the trade show order page. A picture loads only when it scrolls into view, and a product with no picture (or one that will not load)
// shows a plain box with its first letters, so a row never jumps or breaks.
// Product photos are framed any way the supplier liked: the product low in the picture, or running off the bottom. For the big cards the page finds where the product is
// (everything that is not the picture's background colour) and moves and zooms the picture a little so the product sits in the middle of its box. It reads the picture
// in a second, separate request: if the picture's host does not allow that, the picture is simply shown as it is, never broken.
type Bounds = { cx: number; cy: number; w: number; h: number };   // the product's box, as fractions of the picture
const boundsCache = new Map<string, Bounds | null>();
function productBounds(src: string): Promise<Bounds | null> {
  if (boundsCache.has(src)) return Promise.resolve(boundsCache.get(src)!);
  return new Promise(done => {
    const finish = (b: Bounds | null) => { if (boundsCache.size > 600) boundsCache.clear(); boundsCache.set(src, b); done(b); };
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.referrerPolicy = 'no-referrer';
    im.onerror = () => finish(null);
    im.onload = () => {
      try {
        const N = 64, k = Math.min(N / im.naturalWidth, N / im.naturalHeight), w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const g = c.getContext('2d', { willReadFrequently: true }); if (!g) return finish(null);
        g.drawImage(im, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data;
        const px = (x: number, y: number) => { const i = (y * w + x) * 4; return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!]; };
        const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
        const bg = [0, 1, 2].map(j => corners.reduce((t, q) => t + q[j]!, 0) / 4);
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const q = px(x, y);
          const away = q[3]! > 24 && Math.hypot(q[0]! - bg[0]!, q[1]! - bg[1]!, q[2]! - bg[2]!) > 32;
          if (away) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        if (x1 < 0) return finish(null);
        const bw = (x1 - x0 + 1) / w, bh = (y1 - y0 + 1) / h;
        finish(bw > 0.97 && bh > 0.97 ? null : { cx: (x0 + x1 + 1) / 2 / w, cy: (y0 + y1 + 1) / 2 / h, w: bw, h: bh });   // a picture that is all product needs nothing
      } catch { finish(null); }   // the host does not let the page read the picture
    };
    im.src = src;
  });
}

export function Thumb({ src: link, name, size = 44, onOpen }: { src: string | null | undefined; name: string; size?: number | 'fill'; onOpen?: () => void }) {
  const src = directImageUrl(link);   // a Dropbox or Google Drive share link is turned into the picture itself, as the Catalogue does
  // the picture is placed to fill its box exactly (position absolute): height 100% alone let a square photo grow taller than the box and be cropped
  const [bad, setBad] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const [bounds, setBounds] = useState<Bounds | null>(null), [loaded, setLoaded] = useState(false), [fit, setFit] = useState<{ origin: string; move: string; zoom: number } | null>(null);
  useEffect(() => { setBounds(null); setLoaded(false); setFit(null); if (size !== 'fill' || !src) return; let live = true; void productBounds(src).then(b => { if (live) setBounds(b); }); return () => { live = false; }; }, [src, size]);
  useEffect(() => {
    const el = img.current;
    if (!bounds || !loaded || !el || !el.naturalWidth || !el.clientWidth) return;
    const W = el.clientWidth, H = el.clientHeight, s = Math.min(W / el.naturalWidth, H / el.naturalHeight), dw = el.naturalWidth * s, dh = el.naturalHeight * s;
    const cx = W / 2 + (bounds.cx - 0.5) * dw, cy = H / 2 + (bounds.cy - 0.5) * dh;   // where the product is in the box, in pixels
    const zoom = Math.max(1, Math.min(0.86 * W / (bounds.w * dw), 0.86 * H / (bounds.h * dh), 1.6));
    setFit({ origin: `${(cx / W) * 100}% ${(cy / H) * 100}%`, move: `${(0.5 - cx / W) * 100}%, ${(0.5 - cy / H) * 100}%`, zoom });
  }, [bounds, loaded]);
  const px = size === 'fill' ? 48 : size;
  const box = { width: size === 'fill' ? '100%' : size, height: size === 'fill' ? '100%' : size, borderRadius: 6, border: '1px solid var(--line)', background: '#fff', flex: '0 0 auto', overflow: 'hidden', position: 'relative', display: 'grid', placeItems: 'center', padding: 0, cursor: src && !bad && onOpen ? 'zoom-in' : 'default' } as const;
  const inner = src && !bad
    ? <img ref={img} src={src} alt={name} referrerPolicy="no-referrer" loading="lazy" decoding="async" onLoad={() => setLoaded(true)} onError={() => setBad(true)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', objectPosition: 'center', display: 'block', ...(fit ? { transformOrigin: fit.origin, transform: `translate(${fit.move}) scale(${fit.zoom})` } : null) }} />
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
        {directImageUrl(p.image) && !bad ? <img src={directImageUrl(p.image)!} alt={p.name} referrerPolicy="no-referrer" onError={() => setBad(true)} style={{ maxWidth: '100%', maxHeight: '65vh', display: 'block', margin: '0 auto', borderRadius: 6 }} /> : <div className="acct-region" style={{ textAlign: 'center', padding: 30 }}>No picture for this product</div>}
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
export function Facts({ p, compact = false }: { p: Pick<Product, 'price' | 'free' | 'available' | 'pending' | 'incoming' | 'eta'> & { retail?: number | null; lifecycle?: string | null }; compact?: boolean }) {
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
          {p.lifecycle && row('Status', <ProductStatusPill status={p.lifecycle} />)}
        </div>
      </details>
    </div>
  );
}

/** A small dot before the product name: green = in stock, red = none, with yellow for "more coming" (green/yellow = in stock and more coming, red/yellow = none, more coming).
 *  No numbers, so someone looking over the rep's shoulder does not see stock levels. */
export function stockDot(p: Pick<Product, 'free' | 'incoming' | 'eta'>): { colours: string; label: string } {
  const inStock = p.free > 0, coming = !!p.incoming || !!p.eta;
  return { colours: inStock ? (coming ? 'green/yellow' : 'green') : coming ? 'red/yellow' : 'red', label: inStock ? (coming ? 'In stock, more coming' : 'In stock') : coming ? 'No stock, more coming' : 'No stock' };
}
export function StockDot({ p }: { p: Pick<Product, 'free' | 'incoming' | 'eta'> }) {
  const d = stockDot(p), first = d.colours.startsWith('green') ? '#2e9d5b' : '#d64545';
  const bg = d.colours.includes('/') ? `linear-gradient(90deg, ${first} 50%, #f2b705 50%)` : first;
  return <span role="img" aria-label={d.label} title={d.label} style={{ display: 'inline-block', width: 11, height: 11, borderRadius: '50%', background: bg, marginRight: 6, verticalAlign: 'baseline', flex: 'none' }} />;
}
