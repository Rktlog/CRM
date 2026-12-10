import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { apiPost } from '../lib/api';
import { errMsg } from '../lib/tradeshow';

// A new customer who wants to become a stockist fills in the Rhino Rhino stockist sign-up page themselves (business, ABN, addresses, terms, signature).
// The rep shows a QR code to scan on their phone, copies the link, or emails it. Radar cannot read the form, so it only notes that it was given out,
// and the email to sales says to wait for the form before authorising the order.
export default function TsStockistForm({ orderId, url, given, customerName, customerEmail, onChange, bare = false }: { orderId?: string; url: string; given: boolean; customerName: string; customerEmail: string | null; onChange: () => void; bare?: boolean }) {   // with no order yet (the New customer screen), onChange just says the form was given out
  const [qr, setQr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => { if (!big) return; const f = (e: KeyboardEvent) => { if (e.key === 'Escape') setBig(false); }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, [big]);
  useEffect(() => { let live = true; QRCode.toDataURL(url, { margin: 1, width: 360 }).then(d => { if (live) setQr(d); }).catch(() => { if (live) setQr(null); }); return () => { live = false; }; }, [url]);
  async function note() { if (given) return; if (!orderId) { onChange(); return; } try { await apiPost(`/tradeshow/orders/${orderId}/stockist-form`, {}); onChange(); } catch (e) { setMsg(errMsg(e)); } }
  async function copy() { try { await navigator.clipboard.writeText(url); setMsg('Link copied.'); } catch { setMsg('Could not copy. Select the link and copy it.'); } void note(); }
  const mail = `mailto:${customerEmail ?? ''}?subject=${encodeURIComponent('Become a Rhino Rhino stockist')}&body=${encodeURIComponent(`Hi ${customerName || 'there'},\n\nThanks for visiting us. To open a wholesale account, please fill in our stockist form:\n${url}\n\nOnce we have it, we will confirm your account details by email.\n`)}`;
  return (
    <div className={bare ? undefined : 'card'} style={{ marginBottom: 16, ...(bare ? { border: '1px dashed var(--line)', borderRadius: 6, padding: 12 } : {}), display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
      <div style={{ flex: 1, minWidth: 240 }}>
        <div className="panel-title">Wants to become a stockist?</div>
        <div style={{ fontSize: 14, marginBottom: 8 }}>Wants to become a stockist? They fill in the Rhino Rhino stockist form on their phone: scan the code, or send them the link. Sales will wait for it before authorising this order.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn" disabled={!qr} onClick={() => { setBig(true); void note(); }}>Show QR</button>
          <button type="button" className="btn secondary" onClick={copy}>Copy link</button>
          <a className="btn secondary" href={mail} onClick={() => void note()}>Email the link</a>
          <a href={url} target="_blank" rel="noreferrer" onClick={() => void note()}>Open the form</a>
          {given && <span className="pill teal">Form given to the customer</span>}
        </div>
        {msg && <div className="acct-region" role="status" style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
      </div>
      {big && qr && (
        <div role="dialog" aria-modal="true" aria-label="Stockist form QR code" onClick={() => setBig(false)} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 18, padding: 20, textAlign: 'center' }}>
          <img src={qr} alt="QR code for the stockist sign-up form" style={{ width: 'min(80vw, 70vh)', height: 'min(80vw, 70vh)', imageRendering: 'pixelated' }} />
          <div style={{ fontSize: 20, fontWeight: 600 }}>Scan with your phone camera to open the Rhino Rhino stockist form</div>
          <button type="button" className="btn" onClick={() => setBig(false)}>Close</button>
        </div>
      )}
    </div>
  );
}
