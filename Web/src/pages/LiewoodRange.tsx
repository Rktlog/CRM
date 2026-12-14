import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPatch } from '../lib/api';
import { useMe } from '../lib/useMe';
import ProductPhoto from '../components/ProductPhoto';
import LiewoodTabs from '../components/LiewoodTabs';
import { PRICE_CHECK, rangePrices, sendFile, shortDay, STATUS_TONE, type PriceCheck, type RangeImport, type RangeItem, type RangeSettings, type RangeView, type SeasonImport } from '../lib/liewood';

// The Liewood range (Products, Liewood, Range and pricing): one row per Liewood SKU, laid out like the Product Range List tab of the Liewood Master File.
// Column groups, left to right: the product, its delivery, the range decision, the units on each uploaded sales order, and the pricing.
// SKU and name stay put while you scroll sideways, and each group can be hidden. The status is the Master File's colour key, and filters the rows.
// Pricing follows the Master File's sums: Distributor EUR = W/S EUR x 0.75 (unless typed over), Purchase AUD = Distributor x EUR/AUD,
// Landed = Purchase + freight, Estimated RRP = Landed x 4, Margin = (Proposed RRP / 1.1 x wholesale/RRP - Landed) / that wholesale price.
// EUR prices, the AUD costs and the margin are costs: managers only (the API leaves the EUR prices out for everyone else).
const PAGE = 300;
const IN_RANGE = '';   // no status: in the range as usual
const DEFAULTS: RangeSettings = { eurAud: 1.79, freight: 0.1, wsRrp: 0.55 };
const money = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : n.toFixed(2));
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : `${(n * 100).toFixed(1)}%`);

/** A cell a manager can type in. It saves when you leave it, if it changed. */
function EditCell({ value, onSave, placeholder, width = 90, right, title, disabled, className }: {
  value: string; onSave: (v: string) => Promise<void>; placeholder?: string; width?: number; right?: boolean; title?: string; disabled?: boolean; className?: string;
}) {
  const [v, setV] = useState(value), [state, setState] = useState<'idle' | 'saving' | 'error'>('idle');
  useEffect(() => { setV(value); }, [value]);
  const save = async () => {
    if (v.trim() === value.trim()) return;
    setState('saving');
    try { await onSave(v.trim()); setState('idle'); } catch (e) { setState('error'); window.alert((e as Error).message); setV(value); }
  };
  return <input className={`lwr-in${className ? ' ' + className : ''}`} value={v} placeholder={placeholder} title={title} disabled={disabled} aria-label={title ?? placeholder}
    onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setV(value); }}
    style={{ width, textAlign: right ? 'right' : 'left', opacity: state === 'saving' ? 0.5 : 1, borderColor: state === 'error' ? 'var(--rust)' : undefined }} />;
}

/** A box to drop one file in (or choose it). */
function Drop({ title, hint, busy, onFile, accept }: { title: string; hint: string; busy: boolean; onFile: (f: File) => void; accept: string }) {
  const [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null);
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); };
  return (
    <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}
      style={{ flex: '1 1 260px', border: `2px dashed ${over ? 'var(--teal)' : 'var(--line)'}`, borderRadius: 6, padding: '12px 14px', background: over ? 'var(--teal-bg)' : 'var(--panel)' }}>
      <div style={{ fontWeight: 600, marginBottom: 2 }}>{title}</div>
      <div className="acct-region" style={{ fontSize: 13, marginBottom: 8 }}>{hint}</div>
      <button type="button" className="btn secondary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : 'Choose the file'}</button>
      <input ref={input} type="file" accept={accept} hidden onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ''; }} />
    </div>
  );
}

/** One of the three settings at the top. It saves when you leave it. */
function Setting({ label, value, shown, onSave, width = 52 }: { label: string; value: number; shown: (n: number) => string; onSave: (n: number) => Promise<void>; width?: number }) {
  const [v, setV] = useState(shown(value));
  useEffect(() => { setV(shown(value)); }, [value, shown]);
  const save = async () => {
    const n = Number(v.replace(/[%\s,]/g, ''));
    if (v.trim() === shown(value) || !Number.isFinite(n)) { setV(shown(value)); return; }
    try { await onSave(n); } catch (e) { window.alert((e as Error).message); setV(shown(value)); }
  };
  return (
    <label className="lwr-set">{label}
      <input value={v} onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} style={{ width }} inputMode="decimal" />
    </label>
  );
}
const plain = (n: number) => String(n);
const percent = (n: number) => `${Math.round(n * 1000) / 10}%`;

type Group = 'product' | 'so' | 'price';

export default function LiewoodRange() {
  const me = useMe(), isManager = me?.role === 'manager';
  const [data, setData] = useState<RangeView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [q, setQ] = useState(''), [status, setStatus] = useState<string | null>(null), [check, setCheck] = useState<'all' | PriceCheck>('all');
  const [season, setSeason] = useState('all'), [cat, setCat] = useState('all'), [onOrders, setOnOrders] = useState(false);
  const [show, setShow] = useState<Record<Group, boolean>>({ product: true, so: true, price: true });
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(() => { apiGet('/liewood/range', { fresh: true }).then((d: RangeView) => { setData(d); setErr(null); }).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setLimit(PAGE); }, [q, status, check, season, cat, onOrders]);

  const settings = data?.settings ?? DEFAULTS;
  async function saveSetting(patch: Partial<RangeSettings>) {
    setData(d => (d ? { ...d, settings: { ...(d.settings ?? DEFAULTS), ...patch } } : d));   // the sums change straight away
    if (!data?.pricingReady) { setMsg({ ok: false, text: 'The prices use your number now, but it is not saved: the settings need a small database change first (liewood-range-pricing.sql).' }); return; }
    const r: { settings: RangeSettings } = await apiPatch('/liewood/range/settings', patch);
    setData(d => (d ? { ...d, settings: r.settings } : d));
  }
  async function addSeasonFile(f: File) {
    if (busy) return;
    if (!/\.xlsx$/i.test(f.name)) { setMsg({ ok: false, text: 'Add the season file as Excel (.xlsx): Liewood\'s Product Data file, or the Forecast Pricing File.' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await sendFile<SeasonImport>('/liewood/range/season-file', f);
      const what = r.kind === 'forecast' ? 'Forecast Pricing File' : 'Liewood Product Data file';
      setMsg({ ok: true, text: `${what} added: ${r.skus.toLocaleString('en-AU')} SKUs (from ${r.tabs.join(', ')}). ${r.onOrders ? `${r.onOrders} of them are on uploaded sales orders: ${r.fed.added} added to the range, ${r.fed.updated} brought up to date.` : 'None of them is on an uploaded sales order yet: they go into the range when their sales order is uploaded.'}${r.problems.length ? ' ' + r.problems.slice(0, 3).join(' ') : ''}` });
      load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  }
  async function importStatuses(f: File) {
    if (busy) return;
    if (!/\.xlsx$/i.test(f.name)) { setMsg({ ok: false, text: 'Add the Master File as Excel (.xlsx). The statuses are the colours of the SKU cells, and a CSV has no colours.' }); return; }
    setBusy(true); setMsg(null);
    try {
      const r = await sendFile<RangeImport>('/liewood/range/import?only=status', f);
      setMsg({ ok: true, text: `Statuses and typed-over distributor prices brought in for ${r.updated.toLocaleString('en-AU')} SKUs. Nothing else changed.` });
      load();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  }
  const setItem = (sku: string, patch: Partial<RangeItem>) => setData(d => (d ? { ...d, items: d.items.map(i => (i.sku === sku ? { ...i, ...patch } : i)) } : d));
  const save = async (sku: string, patch: Record<string, unknown>, local: Partial<RangeItem>) => { await apiPatch('/liewood/range', { sku, ...patch }); setItem(sku, local); };
  const toPrice = (v: string) => (v ? Math.round(Number(v.replace(/[$€,\s]/g, '')) * 100) / 100 : null);

  const items = useMemo(() => data?.items ?? [], [data]);
  const orders = data?.orders ?? [];
  const seasons = useMemo(() => [...new Set(items.map(i => i.season ?? ''))].filter(Boolean).sort(), [items]);
  const cats = useMemo(() => [...new Set(items.map(i => i.category ?? ''))].filter(Boolean).sort(), [items]);
  const statusCount = useMemo(() => { const c: Record<string, number> = {}; for (const i of items) c[i.status ?? IN_RANGE] = (c[i.status ?? IN_RANGE] ?? 0) + 1; return c; }, [items]);
  const checkCount = useMemo(() => { const c: Record<string, number> = {}; for (const i of items) c[i.check] = (c[i.check] ?? 0) + 1; return c; }, [items]);
  const statuses = useMemo(() => {   // the colour key, plus anything older that is in the data
    const known = data?.statuses ?? [];
    return [...known, ...Object.keys(statusCount).filter(s => s !== IN_RANGE && !known.includes(s))];
  }, [data, statusCount]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter(i => {
      if (status !== null && (i.status ?? IN_RANGE) !== status) return false;
      if (check !== 'all' && i.check !== check) return false;
      if (season !== 'all' && i.season !== season) return false;
      if (cat !== 'all' && i.category !== cat) return false;
      if (onOrders && !i.orderedTotal) return false;
      if (words.length) { const hay = [i.sku, i.ean, i.name, i.colour, i.category, i.productType].join(' ').toLowerCase(); if (!words.every(w => hay.includes(w))) return false; }
      return true;
    });
  }, [items, q, status, check, season, cat, onOrders]);
  const inRange = statusCount[IN_RANGE] ?? 0;
  const hasStatuses = items.some(i => i.status);

  // the column groups, so the band above lines up with the columns under it
  const groups: { key: string; label: ReactNode; cls: string; cols: number; on: boolean }[] = [
    { key: 'product', label: '', cls: 'g-product', cols: 7, on: show.product },
    { key: 'delivery', label: 'Delivery', cls: 'g-delivery', cols: 2, on: true },
    { key: 'range', label: 'Range', cls: 'g-range', cols: 2, on: true },
    { key: 'so', label: 'Units on each sales order (click one to open it)', cls: 'g-so', cols: orders.length + 1, on: show.so },
    { key: 'price', label: isManager ? 'Pricing (managers only)' : 'Prices', cls: 'g-price', cols: isManager ? 9 : 3, on: show.price },
  ];
  const chip = (key: string | null, label: string, count: number, tone?: string) => (
    <button key={key ?? 'all'} type="button" className={`lwr-chip${status === key ? ' on' : ''}`} onClick={() => setStatus(key)} aria-pressed={status === key}>
      {tone !== undefined && <span className="sw" style={{ background: tone }} />}{label} <span className="n">{count.toLocaleString('en-AU')}</span>
    </button>
  );
  const toggle = (g: Group, label: string) => (
    <button type="button" className={`btn ${show[g] ? '' : 'secondary'}`} style={{ padding: '5px 10px', fontSize: 13 }} aria-pressed={show[g]} onClick={() => setShow(s => ({ ...s, [g]: !s[g] }))}>{label}</button>
  );

  return (
    <>
      <LiewoodTabs />
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 10 }}>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1 style={{ marginBottom: 2 }}>Liewood range</h1>
          {data && <div className="acct-region" style={{ fontSize: 13.5 }}>{items.length.toLocaleString('en-AU')} SKUs · {inRange.toLocaleString('en-AU')} in range · {orders.length} sales order{orders.length === 1 ? '' : 's'}</div>}
        </div>
        {isManager && data && (
          <div className="lwr-sets" title="The Master File's settings: the AUD prices and the margin use them">
            <Setting label="EUR/AUD" value={settings.eurAud} shown={plain} onSave={n => saveSetting({ eurAud: n })} />
            <Setting label="Freight" value={settings.freight} shown={percent} onSave={n => saveSetting({ freight: n / 100 })} />
            <Setting label="Wholesale/RRP" value={settings.wsRrp} shown={plain} onSave={n => saveSetting({ wsRrp: n })} />
          </div>
        )}
        {isManager && <button type="button" className="btn secondary" aria-expanded={filesOpen} onClick={() => setFilesOpen(o => !o)}>Files {filesOpen ? '▴' : '▾'}</button>}
      </div>

      {isManager && filesOpen && (
        <div className="section" style={{ maxWidth: 900 }}>
          <div className="acct-region" style={{ fontSize: 13.5, marginBottom: 8 }}>Add both files once each season. When a sales order is uploaded on the Orders tab, its new SKUs are filled in from them. The delivery to Australia, ranged, status and the proposed RRP are typed in here and never changed by a file.</div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Drop title="Liewood Product Data file" hint="From Liewood: EUR prices and drop dates." accept=".xlsx" busy={busy} onFile={f => void addSeasonFile(f)} />
            <Drop title="Forecast Pricing File" hint="Ours: category, order increment and AUD RRP." accept=".xlsx" busy={busy} onFile={f => void addSeasonFile(f)} />
          </div>
          {data && data.files.length > 0 && (
            <div className="acct-region" style={{ marginTop: 10, fontSize: 13 }}>
              In Radar now: {data.files.map((f, k) => <span key={k}>{k ? ' · ' : ''}{f.file} ({f.kind === 'forecast' ? 'Forecast Pricing File' : 'Product Data'}, {f.skus.toLocaleString('en-AU')} SKUs, {shortDay(f.at)})</span>)}
            </div>
          )}
          {!hasStatuses && items.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <Drop title="Bring in the statuses, once" hint="The Liewood Master File as Excel. Only the status colours and the typed-over distributor prices are taken; nothing else changes." accept=".xlsx" busy={busy} onFile={f => void importStatuses(f)} />
            </div>
          )}
        </div>
      )}
      {msg && <div className={msg.ok ? 'save-msg ok' : 'save-msg err'} role={msg.ok ? 'status' : 'alert'} style={{ maxWidth: 900 }}>{msg.text}</div>}

      <div className="section">
        {err && <div className="save-msg err" role="alert">{err}</div>}
        {!err && !data && <div className="acct-region">Loading…</div>}
        {data && data.orderSkusNotInRange > 0 && (
          <div className="save-msg err" style={{ maxWidth: 900 }}>{data.orderSkusNotInRange} SKU{data.orderSkusNotInRange === 1 ? ' is' : 's are'} on uploaded Liewood sales orders but not in the range. Add the season's Liewood Product Data file and Forecast Pricing File (Files, above) to fill them in.</div>
        )}
        {data && items.length === 0 && <div className="empty-state">The range is empty.</div>}
        {items.length > 0 && (
          <>
            <div className="lwr-chips" role="group" aria-label="Status">
              {chip(null, 'All', items.length)}
              {chip(IN_RANGE, 'In range', inRange, 'var(--panel)')}
              {statuses.map(s => chip(s, s, statusCount[s] ?? 0, STATUS_TONE[s] ?? '#eee'))}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', margin: '10px 0' }}>
              <input className="lwr-field" value={q} onChange={e => setQ(e.target.value)} placeholder="Search SKU, EAN, name, colour" style={{ width: 240 }} aria-label="Search" />
              <select className="lwr-field" value={season} onChange={e => setSeason(e.target.value)} aria-label="Season"><option value="all">All seasons</option>{seasons.map(s => <option key={s} value={s}>{s}</option>)}</select>
              <select className="lwr-field" value={cat} onChange={e => setCat(e.target.value)} aria-label="Category"><option value="all">All categories</option>{cats.map(s => <option key={s} value={s}>{s}</option>)}</select>
              <select className="lwr-field" value={check} onChange={e => setCheck(e.target.value as 'all' | PriceCheck)} aria-label="Price check">
                <option value="all">Price check: all</option>
                {(Object.keys(PRICE_CHECK) as PriceCheck[]).map(k => <option key={k} value={k}>{PRICE_CHECK[k].label} ({checkCount[k] ?? 0})</option>)}
              </select>
              <label style={{ fontSize: 13, display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={onOrders} onChange={e => setOnOrders(e.target.checked)} /> Only SKUs on orders</label>
              <span style={{ flex: 1 }} />
              <span className="acct-region" style={{ fontSize: 13 }}>Show:</span>
              {toggle('product', 'Product details')}{toggle('so', 'Sales orders')}{toggle('price', isManager ? 'Pricing' : 'Prices')}
            </div>
            <div className="acct-region" style={{ fontSize: 13, marginBottom: 6 }}>{shown.length.toLocaleString('en-AU')} of {items.length.toLocaleString('en-AU')} SKUs</div>

            <div className="lwr-wrap">
              <table className="lwr">
                <thead>
                  <tr className="band">
                    <th className="g-product s1">Product</th><th className="g-product s2" />
                    {groups.filter(g => g.on).map(g => <th key={g.key} className={g.cls} colSpan={g.cols}>{g.label}</th>)}
                  </tr>
                  <tr className="cols">
                    <th className="g-product s1">SKU<br /><span className="sub">EAN</span></th><th className="g-product s2">Name</th>
                    {show.product && <>
                      <th className="g-product">Season</th><th className="g-product">Essential</th><th className="g-product">Category</th><th className="g-product">Product type</th><th className="g-product">Colour</th>
                      <th className="g-product num" title="Order increment from Liewood (the Master File, then the Forecast Pricing File)">Liewood<br />incr.</th>
                      <th className="g-product num" title="Order increment on the product in DEAR">DEAR<br />incr.</th>
                    </>}
                    <th className="g-delivery">Drop to EUR<br /><span className="sub">Product Data file</span></th><th className="g-delivery">Drop to AUS<br /><span className="sub">typed in</span></th>
                    <th className="g-range">Confirmed<br />to range</th><th className="g-range">Status</th>
                    {show.so && <>
                      {orders.map(o => <th key={o.id} className="g-so so" title={`Open ${o.so}${o.name ? ' ' + o.name : ''}`}><Link to={`/liewood/${o.id}`}>{o.so}</Link>{o.name && <span className="sub nm">{o.name}</span>}</th>)}
                      <th className="g-so num">Total<br />ordered</th>
                    </>}
                    {show.price && (isManager ? <>
                      <th className="g-price num" title="Liewood's wholesale price">W/S<br />EUR</th>
                      <th className="g-price num" title="W/S EUR x 0.75, unless a price is typed in">Distributor<br />EUR</th>
                      <th className="g-price num" title="Distributor EUR x EUR/AUD">Purchase<br />AUD</th>
                      <th className="g-price num" title="Purchase AUD + freight">Landed<br />AUD</th>
                      <th className="g-price num" title="Landed AUD x 4">Estimated<br />RRP</th>
                      <th className="g-price num">Proposed<br />RRP</th>
                      <th className="g-price num" title="Wholesale AUD = Proposed RRP / 1.1 x wholesale/RRP. Margin = (wholesale AUD - landed AUD) / wholesale AUD">Margin</th>
                      <th className="g-price num">DEAR<br />RRP</th><th className="g-price">Price check</th>
                    </> : <>
                      <th className="g-price num">Proposed<br />RRP</th><th className="g-price num">DEAR<br />RRP</th><th className="g-price">Price check</th>
                    </>)}
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map(i => {
                    const p = isManager ? rangePrices(i, settings) : null, qty = new Map(i.ordered.map(o => [o.id, o.qty]));
                    return (
                      <tr key={i.sku} style={{ background: i.status ? STATUS_TONE[i.status] ?? '#eee' : undefined }}>
                        <td className="s1"><div className="sku"><ProductPhoto url={i.imageUrl} name={i.name ?? i.sku} sku={i.sku} size={36} /><div><code>{i.sku}</code>{i.ean && <small>{i.ean}</small>}</div></div></td>
                        <td className="s2" title={i.name ?? ''}>{i.name}</td>
                        {show.product && <>
                          <td>{i.season}</td><td>{i.essential && /^yes$/i.test(i.essential) ? <span className="pill teal">YES</span> : i.essential}</td>
                          <td>{i.category}</td><td>{i.productType}</td><td>{i.colour}</td>
                          <td className="num">{i.orderIncrement ?? ''}</td><td className="num" title={i.inDear ? '' : 'Not in DEAR'}>{i.dearIncrement ?? ''}</td>
                        </>}
                        <td>{i.dropEur}</td>
                        <td>{isManager ? <EditCell value={i.dropAus ?? ''} width={110} placeholder="e.g. July 2026" title="Drop delivery to Australia" onSave={v => save(i.sku, { dropAus: v }, { dropAus: v || null })} /> : i.dropAus}</td>
                        <td>{isManager ? <EditCell value={i.ranged ?? ''} width={118} placeholder="Y / N" title="Confirmed to range" onSave={v => save(i.sku, { ranged: v }, { ranged: v || null })} /> : i.ranged}</td>
                        <td>{isManager
                          ? <select className="lwr-in" value={i.status ?? IN_RANGE} aria-label={`Status of ${i.sku}`} onChange={e => { const v = e.target.value; void save(i.sku, { status: v }, { status: v || null }).catch(x => window.alert((x as Error).message)); }}>
                              <option value={IN_RANGE}>In range</option>{statuses.map(s => <option key={s} value={s}>{s}</option>)}
                            </select>
                          : (i.status ?? 'In range')}</td>
                        {show.so && <>
                          {orders.map(o => { const n = qty.get(o.id); return <td key={o.id} className={`num so${n === 0 ? ' zero' : ''}`}>{n ?? ''}</td>; })}
                          <td className="num tot">{i.orderedTotal || ''}</td>
                        </>}
                        {show.price && (isManager ? <>
                          <td className="num">{money(i.wspEur)}</td>
                          <td className="num">{p || i.distributorEur != null
                            ? <EditCell value={i.distributorEur == null ? '' : money(i.distributorEur)} placeholder={p && !p.typed ? money(p.distributor) : ''} width={70} right className={i.distributorEur != null ? 'typed' : ''}
                                disabled={!data?.pricingReady} title={!data?.pricingReady ? 'Typing a distributor price needs a small database change first (liewood-range-pricing.sql).' : i.distributorEur != null ? 'Typed in. Clear it to go back to W/S EUR x 0.75.' : 'W/S EUR x 0.75. Type a price to use a different one.'}
                                onSave={v => save(i.sku, { distributorEur: v }, { distributorEur: toPrice(v) })} />
                            : ''}</td>
                          <td className="num">{money(p?.purchase)}</td><td className="num">{money(p?.landed)}</td><td className="num">{money(p?.estimatedRrp)}</td>
                          <td className="num"><EditCell value={money(i.proposedRrp)} width={70} right title="Proposed RRP" onSave={v => {
                            const r = toPrice(v);
                            return save(i.sku, { proposedRrp: v }, { proposedRrp: r, check: !i.inDear || i.dearRrp == null ? 'not_in_dear' : r == null ? 'no_proposed' : Math.abs(r - i.dearRrp) < 0.005 ? 'match' : 'differs' });
                          }} /></td>
                          <td className={`num${p?.margin != null && p.margin < 0 ? ' neg' : ''}`}>{pct(p?.margin)}</td>
                          <td className="num">{money(i.dearRrp)}</td><td><span className={`pill ${PRICE_CHECK[i.check].tone}`}>{PRICE_CHECK[i.check].label}</span></td>
                        </> : <>
                          <td className="num">{money(i.proposedRrp)}</td><td className="num">{money(i.dearRrp)}</td><td><span className={`pill ${PRICE_CHECK[i.check].tone}`}>{PRICE_CHECK[i.check].label}</span></td>
                        </>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {shown.length > limit && <div style={{ marginTop: 8 }}><button type="button" className="btn secondary" onClick={() => setLimit(l => l + PAGE)}>Show {Math.min(PAGE, shown.length - limit)} more</button></div>}
            <div className="acct-region" style={{ marginTop: 8, fontSize: 13 }}>
              Click a photo to see it large. The sales order columns are the orders on the Orders tab. DEAR's RRP and increment come from DEAR every hour. Nothing here changes DEAR.
              {isManager && ' Distributor EUR in grey is W/S EUR x 0.75; in bold it was typed in.'}
            </div>
          </>
        )}
      </div>
    </>
  );
}
