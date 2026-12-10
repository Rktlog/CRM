import { useState } from 'react';
import { apiPostText } from '../lib/api';
import { $, errMsg, shortDay } from '../lib/tradeshow';
import { fileToBase64, type Proposal } from '../lib/tsExtra';

// Trade Shows page, managers only: choose one Excel workbook and every tab that lists a past show's orders becomes a past show for the Sales Comparison.
// The same reader as "Load from the Excel workbook" on a show, but it is not tied to any show, so it never skips the most recent one. Nothing is saved until the manager has looked and pressed Save.
type Saved = { saved: number; created: string[]; updated: string[]; skipped: string[]; ordersSaved?: number; ordersNote?: string | null };
export default function TsPastShows({ onSaved }: { onSaved: () => void }) {
  const [busy, setBusy] = useState<'read' | 'save' | null>(null);
  const [p, setP] = useState<Proposal | null>(null);
  const [off, setOff] = useState<Record<number, boolean>>({});
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Saved | null>(null);

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy('read'); setErr(null); setDone(null); setP(null); setOff({});
    try { setP(await apiPostText('/tradeshow/past-shows/import/read', JSON.stringify({ file: { name: f.name, data: await fileToBase64(f) } }), 'text/plain')); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  }
  async function save() {
    if (!p) return;
    setBusy('save'); setErr(null);
    try {
      const r: Saved = await apiPostText('/tradeshow/past-shows/import/save', JSON.stringify({ oldShows: p.oldShows.filter((_, i) => off[i] !== true) }), 'text/plain');
      setDone(r); setP(null); onSaved();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(null); }
  }
  return (
    <div className="card" style={{ maxWidth: 820, marginBottom: 12 }}>
      <div className="panel-title">Add past shows from Excel</div>
      <div className="acct-region" style={{ fontSize: 13, marginBottom: 8 }}>Choose the trade show workbook. Every tab that lists a past show's orders or daily sales becomes a past show for the Sales Comparison. You see what was found before anything is saved. Logins and bank details are skipped.</div>
      <input type="file" accept=".xlsx,.xlsm,.xls,.csv" disabled={busy !== null} onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {busy === 'read' && <div className="acct-region" style={{ marginTop: 8 }}>Claude is reading the workbook. This takes a minute or two.</div>}
      {err && <div className="save-msg err" role="alert">{err}</div>}
      {done && (
        <div className="save-msg ok" role="status">
          Saved {done.saved} past {done.saved === 1 ? 'show' : 'shows'}{done.created.length ? `. New: ${done.created.join(', ')}` : ''}{done.updated.length ? `. Updated: ${done.updated.join(', ')}` : ''}.
          {done.skipped.length > 0 && <div>Left as they are, because Radar already has their real orders: {done.skipped.join(', ')}.</div>}
          {(done.ordersSaved ?? 0) > 0 && <div>{done.ordersSaved} orders were kept with them.</div>}
          {done.ordersNote && <div>{done.ordersNote}</div>}
          <div>See them in <a href="/trade-shows/compare">Compare shows</a>, or open one under Past shows below.</div>
        </div>
      )}
      {p && (
        <div style={{ marginTop: 12 }}>
          <div className="acct-region" style={{ fontSize: 13 }}>Tabs read: {p.sheetsRead.join(', ') || 'none'}{p.skippedRows ? ` · ${p.skippedRows} rows with logins or bank details were skipped` : ''}</div>
          {!p.oldShows.length && <div className="empty-state">No past shows were found in this file.</div>}
          {p.warnings.length > 0 && <div className="save-msg err" style={{ marginTop: 8 }}>{p.warnings.map((w, i) => <div key={i}>{w}</div>)}</div>}
          {p.notes.length > 0 && <div style={{ margin: '8px 0', fontSize: 13.5 }}><b>Claude's notes</b>{p.notes.map((n, i) => <div key={i}>{n}</div>)}</div>}
          {p.oldShows.length > 0 && <>
            <div className="panel-title" style={{ marginTop: 12 }}>Past shows ({p.oldShows.length})</div>
            {p.oldShows.map((s, i) => <div key={i} style={{ padding: '3px 0', fontSize: 14 }}>
              <input type="checkbox" checked={off[i] !== true} onChange={e => setOff(o => ({ ...o, [i]: !e.target.checked }))} style={{ marginRight: 8 }} />
              <b>{s.name}</b> <span className="acct-region">{shortDay(s.startsOn)} · {s.days.length} days · {$(s.days.reduce((a, d) => a + d.sales, 0))} sales ex GST{s.bundles.length ? ` · ${s.bundles.length} bundles` : ''}{s.orders?.length ? ` · ${s.orders.length} orders` : ' · no order list found'}</span></div>)}
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button type="button" className="btn" disabled={busy !== null} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save what is ticked'}</button>
              <button type="button" className="btn secondary" disabled={busy !== null} onClick={() => setP(null)}>Cancel</button>
            </div>
          </>}
        </div>
      )}
    </div>
  );
}
