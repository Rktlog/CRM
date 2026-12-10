import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiGet } from '../lib/api';
import { $, errMsg, shortDay } from '../lib/tradeshow';
import { RevealBar, useReveal } from '../lib/reveal';
import { tableBox, td, tdr, th, type PastProduct, type PastShow } from '../lib/tsExtra';

// One past show: every order written at it, what sold best, who bought, and who to approach for the next one.
// Customer names and amounts stay hidden until a row is clicked, like the order lists at a live show.
const units = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
function Products({ title, rows }: { title: string; rows: PastProduct[] }) {
  if (!rows.length) return null;
  return (
    <div style={{ flex: '1 1 380px', minWidth: 0 }}>
      <div className="panel-title">{title}</div>
      <div style={tableBox}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th style={th}>#</th><th style={th}>Product</th><th style={{ ...th, textAlign: 'right' }}>Units</th><th style={{ ...th, textAlign: 'right' }}>Sales ex GST</th></tr></thead>
        <tbody>{rows.map((p, i) => <tr key={p.sku}><td style={td}>{i + 1}</td><td style={td}>{p.name}<div className="acct-region" style={{ fontSize: 12 }}>{p.sku}{p.brand ? ` · ${p.brand}` : ''}</div></td><td style={tdr}>{units(p.units)}</td><td style={tdr}>{$(p.sales)}</td></tr>)}</tbody>
      </table></div>
    </div>
  );
}

export default function TradeShowPast() {
  const { id } = useParams();
  const [d, setD] = useState<PastShow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const rv = useReveal();
  useEffect(() => { setD(null); apiGet(`/tradeshow/past-shows/${id}`, { fresh: true }).then(setD).catch(e => setErr(errMsg(e))); }, [id]);

  if (err) return <><Link to="/trade-shows">Trade Shows</Link><div className="save-msg err" role="alert">{err}</div></>;
  if (!d) return <div className="acct-region">Loading…</div>;
  const s = d.show;
  return (
    <>
      <div><Link to="/trade-shows">Trade Shows</Link></div>
      <h1 style={{ margin: '4px 0' }}>{s.name}</h1>
      <div className="acct-region" style={{ marginBottom: 14 }}>{shortDay(s.startsOn)}{s.endsOn !== s.startsOn ? ` to ${shortDay(s.endsOn)}` : ''} · past show</div>
      {d.note && <div className="empty-state">{d.note}</div>}
      {d.ready && d.orders.length > 0 && <>
        <div className="acct-region" style={{ fontSize: 13.5, marginBottom: 14, maxWidth: 720 }}>
          {d.orders.length} orders. {d.matched} found in Radar{d.notInRadar ? `, ${d.notInRadar} not found (their products are not counted below)` : ''}. Sales are ex GST from the DEAR order lines. Voided, draft and credited orders are left out.
        </div>
        <div className="section" style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          <Products title="Top 10 products by units" rows={d.topByUnits} />
          <Products title="Top 10 products by sales" rows={d.topBySales} />
        </div>
        {d.topBrands.length > 0 && <div className="section">
          <div className="panel-title">Top brands</div>
          <div style={{ ...tableBox, maxWidth: 560 }}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Brand</th><th style={{ ...th, textAlign: 'right' }}>Units</th><th style={{ ...th, textAlign: 'right' }}>Sales ex GST</th></tr></thead>
            <tbody>{d.topBrands.map(b => <tr key={b.brand}><td style={td}>{b.brand}</td><td style={tdr}>{units(b.units)}</td><td style={tdr}>{$(b.sales)}</td></tr>)}</tbody>
          </table></div>
        </div>}
        <div className="section">
          <div className="panel-title">Who ordered: people to approach for the next show</div>
          <div className="acct-region" style={{ fontSize: 13, marginBottom: 8 }}>Biggest first. "Orders since" counts the orders they placed after the show finished, so you can see who has gone quiet.</div>
          <RevealBar rv={rv} />
          <div style={tableBox}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Customer</th><th style={th}>State</th><th style={th}>New or existing</th><th style={{ ...th, textAlign: 'right' }}>Orders at show</th><th style={{ ...th, textAlign: 'right' }}>Sales at show</th><th style={{ ...th, textAlign: 'right' }}>Orders since</th><th style={th}>Last order</th></tr></thead>
            <tbody>{d.approach.map((c, i) => { const k = `c${i}`; return (
              <tr key={k} {...rv.rowProps(k)}>
                <td style={td}>{rv.on(k) && c.accountId ? <Link to={`/accounts/${c.accountId}`}>{c.name}</Link> : rv.mask(k, c.name)}</td>
                <td style={td}>{c.state ?? ''}</td><td style={td}>{c.kind === 'new' ? 'New' : c.kind === 'existing' ? 'Existing' : ''}</td>
                <td style={tdr}>{c.orders}</td><td style={tdr}>{rv.mask(k, $(c.sales))}</td><td style={tdr}>{c.accountId ? c.ordersSince : ''}</td><td style={td}>{c.lastOrder ? shortDay(c.lastOrder) : ''}</td>
              </tr>); })}</tbody>
          </table></div>
        </div>
        <div className="section">
          <div className="panel-title">All orders at this show ({d.orders.length})</div>
          <div style={tableBox}><table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Order</th><th style={th}>Date</th><th style={th}>Customer</th><th style={th}>Status</th><th style={{ ...th, textAlign: 'right' }}>Total (sheet)</th><th style={th}>In Radar</th></tr></thead>
            <tbody>{d.orders.map((o, i) => { const k = `o${i}`; return (
              <tr key={k} {...rv.rowProps(k)}>
                <td style={td}>{o.number}</td><td style={td}>{o.date ? shortDay(o.date) : ''}</td>
                <td style={td}>{rv.on(k) && o.accountId ? <Link to={`/accounts/${o.accountId}`}>{o.customer}</Link> : rv.mask(k, o.customer)}</td>
                <td style={td}>{o.status ?? ''}</td><td style={tdr}>{o.sheetTotal === null ? '' : rv.mask(k, $(o.sheetTotal))}</td><td style={td}>{o.inRadar ? 'Yes' : 'Not found'}</td>
              </tr>); })}</tbody>
          </table></div>
        </div>
      </>}
    </>
  );
}
