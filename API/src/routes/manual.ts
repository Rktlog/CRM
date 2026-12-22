import { Router } from 'express';
import { addGuide, deleteGuide, getGuidePdf, listGuides, replacePdf, updateGuide } from '../lib/manual';
import { MAX_GUIDE_PDF, ManualError } from '../lib/manualCore';

// The Manual (Tools & Administration, and the Manual box on Trade Shows): how-to guides as PDFs. Everyone signed in can read; managers add, change and delete.
//   GET    /manual/guides?section=tradeshows   the guides (no PDFs), all or one section, and the list of sections
//   GET    /manual/guides/:id/pdf              the PDF itself
//   POST   /manual/guides?section=&title=&summary=&sort=   the PDF as the body (application/octet-stream), its name in X-File-Name (URL-encoded)
//   PATCH  /manual/guides/:id                  { section, title, summary, sort }
//   POST   /manual/guides/:id/pdf              a new PDF as the body, to replace the old one
//   DELETE /manual/guides/:id
export const manualRouter = Router();

const fail = (res: any, e: unknown, what: string) => {
  if (e instanceof ManualError) return res.status(e.status).json({ error: e.message });
  console.error(`manual ${what} failed:`, e);
  return res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
};
const managersOnly = (req: any, res: any) => { if (req.rep!.role !== 'manager') { res.status(403).json({ error: 'Only managers can change the Manual.' }); return false; } return true; };
const decode = (v: unknown): string => { try { return decodeURIComponent(String(v ?? '')); } catch { return String(v ?? ''); } };
async function readBody(req: AsyncIterable<Uint8Array>, max: number): Promise<Buffer> {
  const parts: Buffer[] = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw new ManualError('That PDF is bigger than 15 MB.', 413); parts.push(Buffer.from(c)); }
  return Buffer.concat(parts);
}
const q = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

manualRouter.get('/guides', async (req, res) => { try { res.json(await listGuides(q(req.query.section))); } catch (e) { fail(res, e, 'list'); } });
manualRouter.get('/guides/:id/pdf', async (req, res) => {
  try {
    const { name, pdf } = await getGuidePdf(req.params.id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${name}"`);
    res.send(pdf);
  } catch (e) { fail(res, e, 'pdf'); }
});
manualRouter.post('/guides', async (req, res) => {
  try {
    if (!managersOnly(req, res)) return;
    const buf = await readBody(req as unknown as AsyncIterable<Uint8Array>, MAX_GUIDE_PDF + 1);
    res.status(201).json({ guide: await addGuide(req.rep!.id, { section: q(req.query.section), title: q(req.query.title), summary: q(req.query.summary), sort: q(req.query.sort) }, buf, decode(req.headers['x-file-name'])) });
  } catch (e) { fail(res, e, 'add'); }
});
manualRouter.patch('/guides/:id', async (req, res) => {
  try { if (!managersOnly(req, res)) return; res.json({ guide: await updateGuide(req.params.id, req.body ?? {}) }); } catch (e) { fail(res, e, 'update'); }
});
manualRouter.post('/guides/:id/pdf', async (req, res) => {
  try {
    if (!managersOnly(req, res)) return;
    const buf = await readBody(req as unknown as AsyncIterable<Uint8Array>, MAX_GUIDE_PDF + 1);
    res.json({ guide: await replacePdf(req.params.id, buf, decode(req.headers['x-file-name'])) });
  } catch (e) { fail(res, e, 'replace'); }
});
manualRouter.delete('/guides/:id', async (req, res) => { try { if (!managersOnly(req, res)) return; await deleteGuide(req.params.id); res.json({ ok: true }); } catch (e) { fail(res, e, 'delete'); } });
