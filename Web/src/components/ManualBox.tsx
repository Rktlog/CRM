import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet } from '../lib/api';
import { useMe } from '../lib/useMe';
import { openGuide, type Guide, type GuideList } from '../lib/manual';

// A short list of the Manual's guides for one section (the Trade Shows page shows its own). Hidden while there is nothing to show, except to a manager, who is told how to add one.
export default function ManualBox({ section, title = 'Manual' }: { section: string; title?: string }) {
  const me = useMe(), isManager = me?.role === 'manager';
  const [list, setList] = useState<GuideList | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { apiGet(`/manual/guides?section=${encodeURIComponent(section)}`).then(setList).catch(() => setList(null)); }, [section]);
  if (!list) return null;
  if (!list.guides.length && !isManager) return null;
  const open = (g: Guide) => { setErr(null); openGuide(g.id).catch((e: Error) => setErr(e.message)); };
  return (
    <div className="section">
      <div style={{ display: 'flex', gap: 12, alignItems: 'baseline' }}>
        <div className="panel-title" style={{ flex: 1 }}>{title}</div>
        <Link to="/manual">{isManager ? 'Add or change guides' : 'All guides'}</Link>
      </div>
      {err && <div className="save-msg err" role="alert">{err}</div>}
      {!list.ready && <div className="acct-region">The Manual is not set up yet. Run manual-guides.sql, then add guides on the Manual page.</div>}
      {list.ready && !list.guides.length && <div className="acct-region">No guides here yet. Add one on the Manual page.</div>}
      {list.guides.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {list.guides.map(g => (
            <button key={g.id} type="button" className="btn secondary" style={{ textAlign: 'left', maxWidth: 340, whiteSpace: 'normal' }} title={g.summary ?? undefined} onClick={() => open(g)}>
              <b>{g.title}</b>{g.summary && <span className="acct-region" style={{ display: 'block', fontSize: 12.5, fontWeight: 400 }}>{g.summary}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
