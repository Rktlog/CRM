import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiGet } from '../lib/api';
import { $, errMsg, type Product } from '../lib/tradeshow';
import { Thumb, Facts, StockDot } from './ProductPic';
import ProductStatusPill from './ProductStatusPill';

// "Show range": a catalogue with pictures, so a rep can show a customer what else there is and add what they pick to the order. It opens on the products that are on the show's stand (if the show has a list);
// a brand or a search shows the rest. The window stays open, so several can be added one after another.
type Range = { brands: { brand: string; n: number }[]; standCount: number; standSkus: string[]; more: boolean; products: Product[] };

export default function ShowRange({ showId, onAdd, onClose }: { showId: string | undefined; onAdd: (p: Product) => void; onClose: () => void }) {
  const [brand, setBrand] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState<Range | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sort, setSort] = useState('');
  const [loading, setLoading] = useState(false);
  const [added, setAdded] = useState<Record<string, number>>({});
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let live = true; setLoading(true);
    const t = setTimeout(() => {
      apiGet(url(0))
        .then((d: Range) => { if (live) { setData(d); setErr(null); } }).catch(e => { if (live) setErr(errMsg(e)); }).finally(() => { if (live) setLoading(false); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [brand, q, showId, sort]);
  const url = (offset: number) => `/tradeshow/products/range?brand=${encodeURIComponent(brand)}&q=${encodeURIComponent(q.trim())}${showId ? `&showId=${showId}` : ''}${offset ? `&offset=${offset}` : ''}${sort ? `&sort=${sort}` : ''}`;
  async function showMore() {
    if (!data || moreBusy) return;
    setMoreBusy(true);
    try { const d: Range = await apiGet(url(data.products.length)); setData(cur => (cur ? { ...cur, more: d.more, products: [...cur.products, ...d.products], standSkus: [...cur.standSkus, ...d.standSkus] } : d)); } catch (e) { setErr(errMsg(e)); } finally { setMoreBusy(false); }
  }
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [onClose]);

  const standSkus = new Set((data?.standSkus ?? []).map(k => k.toUpperCase()));   // which of these are on the show's stand
  const onStand = (p: Product) => standSkus.has(p.sku.toUpperCase());
  const add = (p: Product) => { onAdd(p); setAdded(a => ({ ...a, [p.sku]: (a[p.sku] ?? 0) + 1 })); };
  const brands = data?.brands ?? [], standCount = data?.standCount ?? 0;

  const card = (p: Product) => (
    <div key={p.sku} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 8, background: '#fff', display: 'grid', gap: 6, alignContent: 'start' }}>
      <div style={{ aspectRatio: '4 / 3', width: '100%' }}><BigPic p={p} /></div>
      <div style={{ fontSize: 13.5, lineHeight: 1.25, display: 'flex', alignItems: 'baseline' }}><StockDot p={p} /><b>{p.name}</b></div>
      <div className="acct-region" style={{ fontSize: 12 }}>{p.sku}{p.increment && p.increment > 1 ? ` · packs of ${p.increment}` : ''}</div>
      <Facts p={p} compact />
      {(p.offer || p.lifecycle || (p.bundles && p.bundles.length > 0)) && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', fontSize: 12.5 }}>
          {p.offer && <span className="pill rust" title={p.offer.name}>{p.offer.pct}% off</span>}
          {p.offer && p.price !== null && <span>now <b>{$(Math.round(p.price * (100 - p.offer.pct)) / 100)}</b></span>}
          {p.bundles?.map(b => <span key={b} className="pill amber" title="Part of a bundle">Bundle: {b}</span>)}
          {p.lifecycle && <ProductStatusPill status={p.lifecycle} />}
        </div>
      )}
      {onStand(p) && <span className="pill teal" style={{ justifySelf: 'start' }}>On the stand</span>}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn" style={{ padding: '4px 10px' }} disabled={p.price === null} onClick={() => add(p)}>Add</button>
        {added[p.sku] ? <span className="acct-region" style={{ fontSize: 12 }}>Added{added[p.sku]! > 1 ? ` ×${added[p.sku]}` : ''}</span> : null}
      </div>
    </div>
  );

  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" role="dialog" aria-label="Show range" onClick={e => e.stopPropagation()} style={{ maxWidth: 1040, width: '96vw', maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <b style={{ fontSize: 16 }}>Show range</b>
          <select aria-label="Brand" value={brand} onChange={e => setBrand(e.target.value)} style={{ minWidth: 160 }}>
            <option value="">{standCount > 0 ? `On the stand (${standCount})` : 'Choose a brand…'}</option>
            {brands.map(b => <option key={b.brand} value={b.brand}>{b.brand} ({b.n})</option>)}
          </select>
          <input type="search" aria-label="Search the range" placeholder="Search by name, SKU or status (eol, new)" value={q} onChange={e => setQ(e.target.value)} style={{ flex: 1, minWidth: 140 }} />
          <select aria-label="Sort" value={sort} onChange={e => setSort(e.target.value)}><option value="">Sort: name</option><option value="discount">Sort: biggest discount</option></select>
          <button type="button" className="btn" onClick={onClose}>Done</button>
        </div>
        {err && <div className="save-msg err" role="alert">{err}</div>}
        {(
          <>
            {!brand && !q && standCount === 0 && <div className="acct-region">Choose a brand to show its range.</div>}
            {loading && !data?.products.length && <div className="acct-region">Loading…</div>}
            {data && (brand || q || standCount > 0) && !loading && data.products.length === 0 && <div className="acct-region">Nothing found.</div>}
            {data && data.products.length > 0 && <>
              <div className="acct-region" style={{ margin: '0 0 8px', fontSize: 12.5 }}>{!brand && !q && standCount > 0 ? 'On the stand: ' : ''}{data.products.length} products{data.more ? ' so far' : ''}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: 10, opacity: loading ? 0.6 : 1 }}>{data.products.map(card)}</div>
              {data.more && <div style={{ textAlign: 'center', marginTop: 12 }}><button type="button" className="btn secondary" disabled={moreBusy} onClick={showMore}>{moreBusy ? 'Loading…' : 'Show more'}</button></div>}
            </>}
          </>
        )}
      </div>
    </div>, document.body);
}

function BigPic({ p }: { p: Product }) {
  return <div style={{ width: '100%', height: '100%' }}><Thumb src={p.image} name={p.name} size="fill" /></div>;
}
