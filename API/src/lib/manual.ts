import { prisma } from './prisma';
import { checkPdf, cleanSection, cleanSort, cleanSummary, cleanTitle, ManualError, SECTIONS, safeName, type SectionKey } from './manualCore';

// The Manual: how-to guides as PDFs. Everyone signed in can read them; managers add, change and delete.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SET_UP = 'The Manual needs a small database change first. Ask whoever looks after Radar to run manual-guides.sql.';
const isMissing = (e: unknown) => /manual_guides/.test(String((e as any)?.message ?? e)) && /(does not exist|relation)/i.test(String((e as any)?.message ?? e));
async function guard<T>(f: () => Promise<T>): Promise<T> {
  try { return await f(); }
  catch (e) { if (e instanceof ManualError) throw e; if (isMissing(e)) throw new ManualError(NOT_SET_UP, 503); throw e; }
}
const idOk = (v: unknown): string => { if (typeof v !== 'string' || !UUID.test(v)) throw new ManualError('That guide was not found.', 404); return v; };

export type Guide = { id: string; section: SectionKey; title: string; summary: string | null; sort: number; fileName: string; sizeKb: number; updatedAt: string };
type Row = { id: string; section: SectionKey; title: string; summary: string | null; sort: number; file_name: string; size: number; updated_at: Date };
const out = (r: Row): Guide => ({ id: r.id, section: r.section, title: r.title, summary: r.summary, sort: r.sort, fileName: r.file_name, sizeKb: Math.max(1, Math.round(Number(r.size) / 1024)), updatedAt: new Date(r.updated_at).toISOString() });

/** Every guide (without the PDFs), or one section's. Before the table exists: an empty list and ready=false, so the page can explain. */
export async function listGuides(section?: unknown): Promise<{ ready: boolean; sections: { key: string; label: string }[]; guides: Guide[] }> {
  const sec = section === undefined || section === '' ? null : cleanSection(section);
  try {
    const rows = await prisma.$queryRaw<Row[]>`select id, section, title, summary, sort, file_name, octet_length(pdf) as size, updated_at from crm.manual_guides
      where (${sec}::text is null or section = ${sec}::text) order by section, sort, lower(title)`;
    return { ready: true, sections: SECTIONS.map(s => ({ ...s })), guides: rows.map(out) };
  } catch (e) { if (isMissing(e)) return { ready: false, sections: SECTIONS.map(s => ({ ...s })), guides: [] }; throw e; }
}
export async function getGuidePdf(id: unknown): Promise<{ name: string; pdf: Buffer }> {
  const gid = idOk(id);
  return guard(async () => {
    const [r] = await prisma.$queryRaw<{ file_name: string; pdf: Buffer }[]>`select file_name, pdf from crm.manual_guides where id = ${gid}::uuid`;
    if (!r) throw new ManualError('That guide was not found.', 404);
    return { name: safeName(r.file_name), pdf: Buffer.from(r.pdf) };
  });
}
export async function addGuide(repId: string, f: { section: unknown; title: unknown; summary?: unknown; sort?: unknown }, buf: Buffer, fileName: string): Promise<Guide> {
  const section = cleanSection(f.section), title = cleanTitle(f.title), summary = cleanSummary(f.summary), sort = cleanSort(f.sort);
  checkPdf(buf);
  return guard(async () => {
    const [r] = await prisma.$queryRaw<Row[]>`insert into crm.manual_guides (section, title, summary, sort, file_name, pdf, created_by)
      values (${section}, ${title}, ${summary}, ${sort}, ${safeName(fileName)}, ${buf}, ${repId}::uuid)
      returning id, section, title, summary, sort, file_name, octet_length(pdf) as size, updated_at`;
    return out(r!);
  });
}
/** Change what a guide is called, its summary, its section or its place in the list. Only what is sent changes. */
export async function updateGuide(id: unknown, f: { section?: unknown; title?: unknown; summary?: unknown; sort?: unknown }): Promise<Guide> {
  const gid = idOk(id);
  const section = f.section === undefined ? null : cleanSection(f.section), title = f.title === undefined ? null : cleanTitle(f.title), sort = f.sort === undefined ? null : cleanSort(f.sort);
  const setSummary = f.summary !== undefined, summary = setSummary ? cleanSummary(f.summary) : null;
  return guard(async () => {
    const [r] = await prisma.$queryRaw<Row[]>`update crm.manual_guides set section = coalesce(${section}::text, section), title = coalesce(${title}::text, title),
      summary = case when ${setSummary} then ${summary}::text else summary end, sort = coalesce(${sort}::int, sort), updated_at = now()
      where id = ${gid}::uuid returning id, section, title, summary, sort, file_name, octet_length(pdf) as size, updated_at`;
    if (!r) throw new ManualError('That guide was not found.', 404);
    return out(r);
  });
}
export async function replacePdf(id: unknown, buf: Buffer, fileName: string): Promise<Guide> {
  const gid = idOk(id); checkPdf(buf);
  return guard(async () => {
    const [r] = await prisma.$queryRaw<Row[]>`update crm.manual_guides set pdf = ${buf}, file_name = ${safeName(fileName)}, updated_at = now() where id = ${gid}::uuid
      returning id, section, title, summary, sort, file_name, octet_length(pdf) as size, updated_at`;
    if (!r) throw new ManualError('That guide was not found.', 404);
    return out(r);
  });
}
export async function deleteGuide(id: unknown): Promise<void> {
  const gid = idOk(id);
  await guard(async () => {
    const r = await prisma.$queryRaw<{ id: string }[]>`delete from crm.manual_guides where id = ${gid}::uuid returning id`;
    if (!r.length) throw new ManualError('That guide was not found.', 404);
  });
}
