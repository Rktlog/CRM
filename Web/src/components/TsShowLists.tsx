import { useState } from 'react';
import { apiDownload, apiPostText, apiPutText } from '../lib/api';
import { errMsg } from '../lib/tradeshow';

// Two lists for one show, each filled from an Excel sheet with one SKU per row (a column headed SKU):
//   the range on the stand: the exact products on display. They get the "On the stand" label.
//   not for this show: products left out of this show's Show range, order search and assistant.
// The sheet is read first and nothing is saved until the manager has seen how many SKUs were found and which were not.
type Checked = { total: number; found: number; skus: string[]; sample: { sku: string; name: string | null }[]; missing: string[]; missingCount: number };

const prod = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;
const toBase64 = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(new Error('That file could not be read.')); r.readAsDataURL(f); });

export default function TsShowList({ showId, kind, title, blurb, count, onChanged }: { showId: string; kind: 'stand' | 'hidden'; title: string; blurb: string; count: number; onChanged: () => void }) {
  const [open, setOpen] = useState(false), [prev, setPrev] = useState<Checked | null>(null), [file, setFile] = useState('');
  const [mode, setMode] = useState<'replace' | 'add'>('replace');
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [done, setDone] = useState<string | null>(null);
  const base = `/tradeshow/shows/${showId}/lists/${kind}`;

  async function pick(f: File | undefined) {
    if (!f) return;
    setBusy(true); setErr(null); setDone(null); setPrev(null); setFile(f.name);
    try { setPrev(await apiPostText(`${base}/check`, JSON.stringify({ file: await toBase64(f) }), 'text/plain')); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  async function save(skus: string[], how: 'replace' | 'add') {
    setBusy(true); setErr(null);
    try {
      const r = await apiPutText(base, JSON.stringify({ skus, mode: how }), 'text/plain');
      setDone(skus.length === 0 && how === 'replace' ? 'The list is empty now.' : `Saved ${prod(r.saved)}. ${r.now} on the list now.${r.skipped ? ` ${r.skipped} skipped (not products).` : ''} It applies within about 30 seconds.`);
      setPrev(null); setFile(''); onChanged();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }

  return (
    <div style={{ margin: '0 0 12px', fontSize: 14 }}>
      <b>{title}:</b> {count ? prod(count) : <span className="acct-region">none yet</span>}
      {' · '}<button type="button" className="link-btn" onClick={() => { setOpen(o => !o); setErr(null); setDone(null); }}>{open ? 'Close' : count ? 'Change' : 'Set it'}</button>
      {open && (
        <div className="card" style={{ marginTop: 8, maxWidth: 600 }}>
          <div className="acct-region" style={{ marginBottom: 8 }}>{blurb} Upload an Excel or CSV file with one SKU per row, in a column headed SKU.</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <label className="btn secondary" style={{ cursor: busy ? 'default' : 'pointer' }}>{busy && !prev ? 'Reading…' : 'Choose a sheet'}
              <input type="file" accept=".xlsx,.xls,.csv" disabled={busy} style={{ display: 'none' }} onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {count > 0 && <>
              <button type="button" className="link-btn" disabled={busy} onClick={() => apiDownload(`${base}/download`, `${kind === 'stand' ? 'on-the-stand' : 'not-for-this-show'}.xlsx`).catch(e => setErr(errMsg(e)))}>Download the current list</button>
              <button type="button" className="link-btn" disabled={busy} onClick={() => { if (window.confirm(`Remove ${prod(count)} from this list?`)) void save([], 'replace'); }}>Empty the list</button>
            </>}
          </div>
          {err && <div className="save-msg err" role="alert" style={{ marginTop: 8 }}>{err}</div>}
          {done && <div className="save-msg" role="status" style={{ marginTop: 8 }}>{done}</div>}
          {prev && (
            <div style={{ marginTop: 10 }}>
              <div><b>{file}</b>: {prev.found} of {prev.total} SKUs {prev.found === 1 ? 'is a product' : 'are products'}.</div>
              {prev.sample.length > 0 && <div className="acct-region" style={{ fontSize: 12.5 }}>{prev.sample.map(s => `${s.sku}${s.name ? ` ${s.name}` : ''}`).join(' · ')}{prev.found > prev.sample.length ? ' …' : ''}</div>}
              {prev.missingCount > 0 && <div style={{ color: 'var(--rust)', fontSize: 13, marginTop: 4 }}>{prev.missingCount} not found and will be skipped: {prev.missing.join(', ')}{prev.missingCount > prev.missing.length ? ' …' : ''}</div>}
              {prev.found > 0 ? (
                <>
                  <div style={{ margin: '8px 0', display: 'grid', gap: 2 }}>
                    <label style={{ display: 'flex', gap: 6 }}><input type="radio" checked={mode === 'replace'} onChange={() => setMode('replace')} /> Replace the list{count ? ` (${count} there now)` : ''}</label>
                    <label style={{ display: 'flex', gap: 6 }}><input type="radio" checked={mode === 'add'} onChange={() => setMode('add')} /> Add to the list</label>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn" disabled={busy} onClick={() => save(prev.skus, mode)}>{busy ? 'Saving…' : `Save ${prod(prev.found)}`}</button>
                    <button type="button" className="btn secondary" disabled={busy} onClick={() => { setPrev(null); setFile(''); }}>Cancel</button>
                  </div>
                </>
              ) : <div style={{ marginTop: 6 }}>Nothing to save. Check the SKUs in the sheet.</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
