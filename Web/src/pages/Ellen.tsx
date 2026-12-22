import { useEffect, useState, type CSSProperties } from 'react';
import { apiGet } from '../lib/api';
import { useAuth } from '../context/AuthContext';

type Block = {
  key: string; label: string; kind: 'month' | 'quarter' | 'half'; years: number[]; status: 'done' | 'partial' | 'future';
  values: Record<string, number[]>; variance: Record<string, number | null>;
};
type NewCell = { customers: number; total: number };
type NewMonth = { key: string; year: number; month: number; status: 'done' | 'partial' | 'future'; newRows: Record<string, NewCell>; reactivatedRows: Record<string, NewCell> };
type NewData = { fy: number; months: NewMonth[]; rows: string[]; afterMonths: number };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
type Data = { fy: number; fyYears: number[]; rows: string[]; blocks: Block[]; asOf: string };

const money = (n: number) => n.toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => `${n > 0 ? '+' : ''}${(n * 100).toFixed(1)}%`;
const isTotal = (row: string) => row.startsWith('TOTAL');
// One colour per year column so the three years are easy to tell apart: the oldest is grey, the middle dark, the newest green.
const YEAR_COLOUR = ['var(--muted)', '#2b2b2b', 'var(--teal)'];
const YEAR_BG = ['transparent', 'transparent', 'var(--teal-bg)'];

// Change: green when up, red when down, bold either way. While the newest quarter or half is still running it says so; a period that has not started shows nothing.
const changeStyle = (v: number | null): CSSProperties => ({ fontWeight: 700, color: v == null ? 'var(--muted)' : v > 0 ? 'var(--teal)' : v < 0 ? 'var(--rust)' : undefined });
const changeText = (v: number | null, status: Block['status']) => (v != null ? pct(v) : status === 'partial' ? 'not finished' : '');

export default function Ellen() {
  const { role } = useAuth();
  const thisFy = (() => { const d = new Date(); return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; })();
  const [fy, setFy] = useState(thisFy);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nb, setNb] = useState<NewData | null>(null);
  const [nbError, setNbError] = useState<string | null>(null);

  useEffect(() => {
    if (role !== 'manager') return;
    setData(null); setError(null);
    apiGet(`/reports/ellen?fy=${fy}`).then(setData).catch(e => setError(e.message));
    setNb(null); setNbError(null);
    apiGet(`/reports/ellen/new-business?fy=${fy}`).then(setNb).catch(e => setNbError(e.message));
  }, [fy, role]);

  if (role !== 'manager') return <div className="empty-state">The Ellen report is for managers.</div>;

  const halves = data ? [data.blocks.filter(b => b.key.startsWith('h1')), data.blocks.filter(b => b.key.startsWith('h2'))] : [];

  return (
    <div className="ledger">
      <div className="ledger-head">
        <div>
          <div className="ledger-tag">Insights &amp; Reporting</div>
          <h1 className="ledger-title">Ellen</h1>
          <div className="ledger-sub">Monthly sales by state, three financial years side by side. Live from Radar, counted the same way as Sales Data.</div>
        </div>
        <select value={fy} onChange={e => setFy(Number(e.target.value))}>
          {[thisFy + 1, thisFy, thisFy - 1, thisFy - 2].map(y => <option key={y} value={y}>FY {y}/{String(y + 1).slice(2)}</option>)}
        </select>
      </div>

      {error && <div style={{ color: 'var(--rust)', fontSize: 13 }}>Couldn't load: {error}</div>}
      {!data && !error && <div style={{ color: 'var(--muted)', fontSize: 13 }}>Loading…</div>}

      {data && (
        <>
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>
            The three columns are {data.fyYears.map(y => `FY ${y}/${String(y + 1).slice(2)}`).join(', ')}, oldest first. Change is the newest year against the year before it, as a share of the year before.
            Green is up, red is down. It is left out ("not finished") while the newest quarter or half is still running, so a part year is not compared with a whole one.
            Sales are goods ex GST on the invoice date, credit notes taken off, marketing and warranty included. MeeQ Custom is the DEAR brand "Miffy Plush - Custom"; only the VIC/HO row leaves it out, and Others is whatever is left, as in Ellen's sheet.
          </p>
          {halves.map((blocks, hi) => (
            <div key={hi} className="card" style={{ marginBottom: 16 }}>
              <h3 style={{ marginTop: 0 }}>{blocks[blocks.length - 1].label}</h3>
              <div className="ledger-table-scroll">
                <table className="ellen-table">
                  <thead>
                    <tr>
                      <th />
                      {blocks.map(b => <th key={b.key} colSpan={b.kind === 'month' ? 3 : 4} className="num-col" style={{ textAlign: 'center', fontWeight: 800, fontSize: 14, color: '#111', borderLeft: '1px solid var(--line)' }}>{b.label}{b.status === 'partial' ? ' (so far)' : b.status === 'future' ? ' (not started)' : ''}</th>)}
                    </tr>
                    <tr>
                      <th />
                      {blocks.flatMap(b => [
                        ...b.years.map((y, i) => <th key={`${b.key}-${i}`} className="num-col" style={{ fontWeight: 700, color: YEAR_COLOUR[i], background: YEAR_BG[i], borderLeft: i === 0 ? '1px solid var(--line)' : undefined }}>{y}</th>),
                        ...(b.kind === 'month' ? [] : [<th key={`${b.key}-v`} className="num-col" style={{ fontWeight: 700 }}>Change</th>]),
                      ])}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map(row => (
                      <tr key={row} style={isTotal(row) ? { fontWeight: 600, background: 'var(--bg)' } : undefined}>
                        <td style={{ whiteSpace: 'nowrap' }}>{row}</td>
                        {blocks.flatMap(b => [
                          ...b.values[row].map((v, i) => (
                            <td key={`${b.key}-${i}`} className="num-col" style={{ color: i === 2 && b.status === 'future' ? 'var(--muted)' : YEAR_COLOUR[i], background: YEAR_BG[i], fontWeight: i === 2 ? 600 : undefined, borderLeft: i === 0 ? '1px solid var(--line)' : undefined }}>
                              {i === 2 && b.status === 'future' ? '–' : money(v)}
                            </td>
                          )),
                          ...(b.kind === 'month' ? [] : [<td key={`${b.key}-v`} className="num-col" style={changeStyle(b.variance[row])}>{changeText(b.variance[row], b.status)}</td>]),
                        ])}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <div className="card" style={{ marginBottom: 16 }}>
            <h3 style={{ marginTop: 0 }}>New &amp; Reactivated Business</h3>
            <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 0 }}>
              <b>New</b> is a customer's very first invoice, counted once in that month. <b>Reactivated</b> is a customer's first invoice after more than {nb?.afterMonths ?? 12} months without one, counted once in that month.
              Their later orders are not counted again. New and Reactivated are the number of customers. The dollar columns are what they were invoiced that month (goods ex GST, credit notes not taken off): New $, Reactivated $ and the two together. Counted by invoice month, like the tables above.
              Personal, marketing and warranty accounts and the internal accounts are left out. Ellen's sheet counted a returning customer in every month they ordered, so these numbers will be lower than hers.
            </p>
            {nbError && <div style={{ color: 'var(--rust)', fontSize: 13 }}>Couldn't load: {nbError}</div>}
            {!nb && !nbError && <div style={{ color: 'var(--muted)', fontSize: 13 }}>Loading…</div>}
            {nb && (() => {
              const fut = (m: NewMonth) => m.status === 'future';
              const sum = (m: NewMonth, f: (c: NewCell) => number) => nb.rows.reduce((t, r) => t + f(m.newRows[r]) + f(m.reactivatedRows[r]), 0);
              const head = { fontWeight: 700 } as const;
              return (
                <div className="ledger-table-scroll">
                  <table className="ellen-table">
                    <thead>
                      <tr>
                        <th />
                        {nb.months.map(m => <th key={m.key} colSpan={5} className="num-col" style={{ textAlign: 'center', fontWeight: 800, fontSize: 14, color: '#111', borderLeft: '1px solid var(--line)' }}>{MONTH_NAMES[m.month]} {m.year}{m.status === 'partial' ? ' (so far)' : fut(m) ? ' (not started)' : ''}</th>)}
                      </tr>
                      <tr>
                        <th />
                        {nb.months.flatMap(m => [
                          <th key={`${m.key}-n`} className="num-col" style={{ ...head, borderLeft: '1px solid var(--line)' }}>New</th>,
                          <th key={`${m.key}-r`} className="num-col" style={head}>Reactivated</th>,
                          <th key={`${m.key}-nd`} className="num-col" style={head}>New $</th>,
                          <th key={`${m.key}-rd`} className="num-col" style={head}>Reactivated $</th>,
                          <th key={`${m.key}-t`} className="num-col" style={head}>Total $</th>,
                        ])}
                      </tr>
                    </thead>
                    <tbody>
                      {nb.rows.map(row => (
                        <tr key={row}>
                          <td style={{ whiteSpace: 'nowrap' }}>{row}</td>
                          {nb.months.flatMap(m => [
                            <td key={`${m.key}-n`} className="num-col" style={{ borderLeft: '1px solid var(--line)', color: fut(m) ? 'var(--muted)' : undefined }}>{fut(m) ? '–' : m.newRows[row].customers}</td>,
                            <td key={`${m.key}-r`} className="num-col" style={{ color: fut(m) ? 'var(--muted)' : undefined }}>{fut(m) ? '–' : m.reactivatedRows[row].customers}</td>,
                            <td key={`${m.key}-nd`} className="num-col" style={{ color: fut(m) ? 'var(--muted)' : undefined }}>{fut(m) ? '–' : money(m.newRows[row].total)}</td>,
                            <td key={`${m.key}-rd`} className="num-col" style={{ color: fut(m) ? 'var(--muted)' : undefined }}>{fut(m) ? '–' : money(m.reactivatedRows[row].total)}</td>,
                            <td key={`${m.key}-t`} className="num-col" style={{ color: fut(m) ? 'var(--muted)' : undefined }}>{fut(m) ? '–' : money(m.newRows[row].total + m.reactivatedRows[row].total)}</td>,
                          ])}
                        </tr>
                      ))}
                      <tr style={{ fontWeight: 600, background: 'var(--bg)' }}>
                        <td>Total</td>
                        {nb.months.flatMap(m => [
                          <td key={`${m.key}-n`} className="num-col" style={{ borderLeft: '1px solid var(--line)' }}>{fut(m) ? '–' : nb.rows.reduce((t, r) => t + m.newRows[r].customers, 0)}</td>,
                          <td key={`${m.key}-r`} className="num-col">{fut(m) ? '–' : nb.rows.reduce((t, r) => t + m.reactivatedRows[r].customers, 0)}</td>,
                          <td key={`${m.key}-nd`} className="num-col">{fut(m) ? '–' : money(nb.rows.reduce((t, r) => t + m.newRows[r].total, 0))}</td>,
                          <td key={`${m.key}-rd`} className="num-col">{fut(m) ? '–' : money(nb.rows.reduce((t, r) => t + m.reactivatedRows[r].total, 0))}</td>,
                          <td key={`${m.key}-t`} className="num-col">{fut(m) ? '–' : money(sum(m, c => c.total))}</td>,
                        ])}
                      </tr>
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </>
      )}
    </div>
  );
}
