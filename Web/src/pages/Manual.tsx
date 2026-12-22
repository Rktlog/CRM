import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { apiDelete, apiGet, apiPatch } from '../lib/api';
import { useMe } from '../lib/useMe';
import { sendFile } from '../lib/liewood';
import { openGuide, type Guide, type GuideList } from '../lib/manual';

// The Manual: how-to guides as PDFs, grouped by the menu they belong to. Everyone signed in can open them; managers add, rename, replace and delete.
const field: CSSProperties = { width: '100%', padding: '8px 10px', border: '1px solid var(--line)', borderRadius: 4, font: 'inherit', background: 'var(--panel)' };
const label: CSSProperties = { display: 'grid', gap: 4, fontSize: 13, color: 'var(--muted)' };

function Edit({ g, sections, onDone, onError }: { g: Guide; sections: GuideList['sections']; onDone: () => void; onError: (m: string) => void }) {
  const [f, setF] = useState({ title: g.title, summary: g.summary ?? '', section: g.section, sort: String(g.sort) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { await apiPatch(`/manual/guides/${g.id}`, { title: f.title, summary: f.summary, section: f.section, sort: f.sort }); onDone(); } catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
      <label style={label}>Title<input style={field} maxLength={120} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
      <label style={label}>One line about it<input style={field} maxLength={300} value={f.summary} onChange={e => setF({ ...f, summary: e.target.value })} /></label>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <label style={{ ...label, flex: 1, minWidth: 180 }}>Section<select style={field} value={f.section} onChange={e => setF({ ...f, section: e.target.value })}>{sections.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <label style={{ ...label, width: 120 }}>Order (small first)<input style={field} inputMode="numeric" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value })} /></label>
      </div>
      <div style={{ display: 'flex', gap: 10 }}><button type="button" className="btn" disabled={busy} onClick={save}>Save</button><button type="button" className="btn secondary" disabled={busy} onClick={onDone}>Cancel</button></div>
    </div>
  );
}

function Card({ g, isManager, sections, reload, setMsg }: { g: Guide; isManager: boolean; sections: GuideList['sections']; reload: () => void; setMsg: (m: { ok: boolean; text: string } | null) => void }) {
  const [editing, setEditing] = useState(false), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const pdf = useRef<HTMLInputElement>(null);
  const replace = async (file: File) => {
    setBusy(true); setMsg(null);
    try { await sendFile(`/manual/guides/${g.id}/pdf`, file); setMsg({ ok: true, text: `New PDF added to "${g.title}".` }); reload(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true); setMsg(null);
    try { await apiDelete(`/manual/guides/${g.id}`); setMsg({ ok: true, text: `Deleted "${g.title}".` }); reload(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); setBusy(false); }
  };
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: 'var(--panel)', padding: 14, display: 'grid', gap: 6, alignContent: 'start' }}>
      <div style={{ fontWeight: 600 }}>{g.title}</div>
      {g.summary && <div style={{ fontSize: 13.5 }}>{g.summary}</div>}
      <div className="acct-region" style={{ fontSize: 12.5 }}>PDF, {g.sizeKb >= 1024 ? `${(g.sizeKb / 1024).toFixed(1)} MB` : `${g.sizeKb} KB`}</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" className="btn" onClick={() => { setMsg(null); openGuide(g.id).catch((e: Error) => setMsg({ ok: false, text: e.message })); }}>Open PDF</button>
        {isManager && <>
          <button type="button" className="link-btn" disabled={busy} onClick={() => setEditing(!editing)}>Edit</button>
          <button type="button" className="link-btn" disabled={busy} onClick={() => pdf.current?.click()}>Replace PDF</button>
          <input ref={pdf} type="file" accept="application/pdf,.pdf" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void replace(f); }} />
          {!sure ? <button type="button" className="link-btn" style={{ color: 'var(--rust, #b3402a)' }} disabled={busy} onClick={() => setSure(true)}>Delete</button>
            : <span>Delete this guide? <button type="button" className="link-btn" style={{ color: 'var(--rust, #b3402a)' }} disabled={busy} onClick={remove}>Yes, delete</button> <button type="button" className="link-btn" onClick={() => setSure(false)}>No</button></span>}
        </>}
      </div>
      {editing && <Edit g={g} sections={sections} onDone={() => { setEditing(false); reload(); }} onError={m => setMsg({ ok: false, text: m })} />}
    </div>
  );
}

function AddGuide({ sections, reload, setMsg }: { sections: GuideList['sections']; reload: () => void; setMsg: (m: { ok: boolean; text: string } | null) => void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [f, setF] = useState({ title: '', summary: '', section: sections[0]?.key ?? 'sales', sort: '100' });
  const [file, setFile] = useState<File | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const add = async () => {
    if (!file) { setMsg({ ok: false, text: 'Choose the PDF first.' }); return; }
    setBusy(true); setMsg(null);
    try {
      await sendFile(`/manual/guides?section=${encodeURIComponent(f.section)}&title=${encodeURIComponent(f.title)}&summary=${encodeURIComponent(f.summary)}&sort=${encodeURIComponent(f.sort)}`, file);
      setMsg({ ok: true, text: `Added "${f.title.trim()}".` }); setF({ ...f, title: '', summary: '' }); setFile(null); setOpen(false); reload();
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  if (!open) return <div><button type="button" className="btn" onClick={() => setOpen(true)}>Add a guide</button></div>;
  return (
    <div style={{ border: '1px solid var(--line)', borderRadius: 4, background: 'var(--panel)', padding: 14, display: 'grid', gap: 8, maxWidth: 640 }}>
      <div className="panel-title">Add a guide</div>
      <label style={label}>Title<input style={field} maxLength={120} placeholder="How to send an email to a customer" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
      <label style={label}>One line about it (optional)<input style={field} maxLength={300} value={f.summary} onChange={e => setF({ ...f, summary: e.target.value })} /></label>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <label style={{ ...label, flex: 1, minWidth: 180 }}>Section<select style={field} value={f.section} onChange={e => setF({ ...f, section: e.target.value })}>{sections.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}</select></label>
        <label style={{ ...label, width: 120 }}>Order (small first)<input style={field} inputMode="numeric" value={f.sort} onChange={e => setF({ ...f, sort: e.target.value })} /></label>
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn secondary" onClick={() => pick.current?.click()}>{file ? 'Choose another PDF' : 'Choose the PDF'}</button>
        <input ref={pick} type="file" accept="application/pdf,.pdf" hidden onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
        {file && <span style={{ fontSize: 13.5 }}>{file.name}</span>}
      </div>
      <div style={{ display: 'flex', gap: 10 }}><button type="button" className="btn" disabled={busy || !f.title.trim()} onClick={add}>Add the guide</button><button type="button" className="btn secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</button></div>
    </div>
  );
}

export default function Manual() {
  const me = useMe(), isManager = me?.role === 'manager';
  const [list, setList] = useState<GuideList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => { apiGet('/manual/guides', { fresh: true }).then((d: GuideList) => { setList(d); setErr(null); }).catch((e: Error) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list?.guides ?? []).filter(g => !t || `${g.title} ${g.summary ?? ''}`.toLowerCase().includes(t));
  }, [list, q]);
  return (
    <>
      <h1>Manual</h1>
      <div className="acct-region" style={{ marginBottom: 14, maxWidth: 700 }}>Step by step guides for using Radar, one PDF for each job. Pick a guide and press Open PDF.</div>
      {err && <div className="save-msg err" role="alert">{err}</div>}
      {msg && <div className={`save-msg ${msg.ok ? '' : 'err'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div>}
      {!list && !err && <div className="empty-state">Loading…</div>}
      {list && !list.ready && <div className="empty-state" style={{ padding: 24 }}>The Manual is not set up yet. Ask whoever looks after Radar to run <b>manual-guides.sql</b>.</div>}
      {list && list.ready && (
        <div style={{ display: 'grid', gap: 22 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <input style={{ ...field, maxWidth: 340 }} type="search" placeholder="Search the guides" aria-label="Search the guides" value={q} onChange={e => setQ(e.target.value)} />
            {isManager && <AddGuide sections={list.sections} reload={load} setMsg={setMsg} />}
          </div>
          {!list.guides.length && <div className="empty-state" style={{ padding: 24 }}>{isManager ? 'No guides yet. Press Add a guide.' : 'No guides yet.'}</div>}
          {list.guides.length > 0 && !shown.length && <div className="empty-state" style={{ padding: 24 }}>No guide matches that.</div>}
          {list.sections.map(s => {
            const gs = shown.filter(g => g.section === s.key);
            if (!gs.length) return null;
            return (
              <div key={s.key} className="section" id={s.key}>
                <div className="panel-title">{s.label}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 12 }}>
                  {gs.map(g => <Card key={g.id} g={g} isManager={isManager} sections={list.sections} reload={load} setMsg={setMsg} />)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
