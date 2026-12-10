import { useCallback, useEffect, useState, type CSSProperties, type MouseEvent } from 'react';

// Hides customer names and money on the trade show lists until someone asks to see them, so a customer or another rep
// looking over the shoulder at the stand cannot read other people's orders. A click on a row shows that row. The
// "Show details" button shows the whole list. Everything hides again after 30 seconds, when the browser tab is left,
// or when the person leaves the page.
const SECONDS = 30;
export const DOTS = '••••••';

export function useReveal() {
  const [open, setOpen] = useState<Record<string, number>>({});
  const [all, setAll] = useState(0);
  const [now, setNow] = useState(Date.now());
  const anything = all > now || Object.values(open).some(t => t > now);
  useEffect(() => {
    if (!anything) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [anything]);
  const hideAll = useCallback(() => { setOpen({}); setAll(0); }, []);
  useEffect(() => {
    const f = () => { if (document.hidden) hideAll(); };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, [hideAll]);
  const on = (key: string) => all > now || (open[key] ?? 0) > now;
  const toggle = (key: string) => { const t = Date.now(); setNow(t); setOpen(o => ({ ...o, [key]: (o[key] ?? 0) > t ? 0 : t + SECONDS * 1000 })); };
  const showAll = () => { const t = Date.now(); setNow(t); setAll(t + SECONDS * 1000); };
  const left = Math.max(0, Math.ceil((all - now) / 1000));
  return {
    on, hideAll, showAll, anything, allOn: all > now, left,
    // Text or a figure, or dots while hidden.
    mask: (key: string, v: string | number | null | undefined) => (on(key) ? v ?? '' : DOTS),
    // Click handlers for a row or tile. Clicks on links and buttons inside it do their own job and do not reveal.
    rowProps: (key: string) => ({
      onClick: (e: MouseEvent) => { if ((e.target as HTMLElement).closest('a,button,input,textarea,select')) return; toggle(key); },
      style: { cursor: 'pointer' } as CSSProperties,
      title: on(key) ? 'Click to hide' : 'Click to show details',
    }),
  };
}
export type Reveal = ReturnType<typeof useReveal>;

export function RevealBar({ rv, what = 'customer names and amounts' }: { rv: Reveal; what?: string }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 10px' }}>
      {rv.allOn
        ? <button type="button" className="btn secondary" onClick={rv.hideAll}>Hide details now</button>
        : <button type="button" className="btn secondary" onClick={rv.showAll}>Show details</button>}
      <span className="acct-region" style={{ fontSize: 12.5 }}>{rv.allOn ? `Hides again in ${rv.left} seconds.` : `The ${what} stay hidden until you click a row or press Show details.`}</span>
    </div>
  );
}
