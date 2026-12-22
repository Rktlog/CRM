// The plain rules behind the Manual (how-to guides as PDFs): the sections, and what a guide may be called and how big its PDF may be. No database.
export const MAX_GUIDE_PDF = 15 * 1024 * 1024;
export const SECTIONS = [
  { key: 'sales', label: 'Sales & Customers' },
  { key: 'orders', label: 'Orders & Finance' },
  { key: 'products', label: 'Products & Catalogue' },
  { key: 'insights', label: 'Insights & Reporting' },
  { key: 'tools', label: 'Tools & Administration' },
  { key: 'tradeshows', label: 'Trade Shows' },
] as const;
export type SectionKey = (typeof SECTIONS)[number]['key'];

export class ManualError extends Error { constructor(message: string, public status = 400) { super(message); } }

export function cleanSection(v: unknown): SectionKey {
  const s = SECTIONS.find(x => x.key === v);
  if (!s) throw new ManualError('Choose which section this guide belongs to.');
  return s.key;
}
export function cleanTitle(v: unknown): string {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (!t) throw new ManualError('Give the guide a title.');
  if (t.length > 120) throw new ManualError('The title can be up to 120 characters.');
  return t;
}
export function cleanSummary(v: unknown): string | null {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  if (t.length > 300) throw new ManualError('The summary can be up to 300 characters.');
  return t || null;
}
export function cleanSort(v: unknown): number {
  if (v === undefined || v === null || v === '') return 100;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new ManualError('The order must be a whole number from 0 to 9999.');
  return n;
}
/** A PDF starts with %PDF-. Anything else (a Word file, a picture) is refused with a plain message. */
export function checkPdf(buf: Buffer): void {
  if (buf.length < 5 || buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new ManualError('That is not a PDF. Save the guide as a PDF and add it again.');
  if (buf.length > MAX_GUIDE_PDF) throw new ManualError('That PDF is bigger than 15 MB.', 413);
}
/** A safe file name for the download header. */
export function safeName(n: string | null | undefined): string {
  const base = String(n ?? '').replace(/[^\w.\- ]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return base ? (/\.pdf$/i.test(base) ? base : `${base}.pdf`) : 'guide.pdf';
}
