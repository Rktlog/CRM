// Tests the plain rules behind the Manual (how-to guides as PDFs): the sections, the title, summary and order, and what counts as a PDF. No database, no internet.
// Run:  npx tsx scripts/test-manual.ts
import { checkPdf, cleanSection, cleanSort, cleanSummary, cleanTitle, MAX_GUIDE_PDF, safeName, SECTIONS } from '../src/lib/manualCore';

let pass = 0, fail = 0;
const ok = (n: string, c: unknown, x = '') => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (x ? '  ' + x : '')); } };
const throws = (f: () => unknown): string | null => { try { f(); return null; } catch (e: any) { return e?.message ?? 'error'; } };

console.log('--- sections');
ok('there is a section for each menu tab and one for Trade Shows', SECTIONS.map(s => s.key).join() === 'sales,orders,products,insights,tools,tradeshows');
ok('a real section is accepted', cleanSection('tradeshows') === 'tradeshows');
ok('an unknown or empty section is refused', !!throws(() => cleanSection('marketing')) && !!throws(() => cleanSection('')) && !!throws(() => cleanSection(undefined)));

console.log('--- title, summary and order');
ok('a title is tidied', cleanTitle('  How to   send an email ') === 'How to send an email');
ok('an empty or too long title is refused', !!throws(() => cleanTitle('   ')) && !!throws(() => cleanTitle('x'.repeat(121))) && cleanTitle('x'.repeat(120)).length === 120);
ok('a summary is optional and tidied', cleanSummary('') === null && cleanSummary(undefined) === null && cleanSummary('  Step   by step ') === 'Step by step');
ok('a summary over 300 characters is refused', !!throws(() => cleanSummary('y'.repeat(301))) && cleanSummary('y'.repeat(300))!.length === 300);
ok('the order defaults to 100 and must be a whole number from 0 to 9999', cleanSort(undefined) === 100 && cleanSort('') === 100 && cleanSort('5') === 5 && cleanSort(0) === 0 && !!throws(() => cleanSort('-1')) && !!throws(() => cleanSort('2.5')) && !!throws(() => cleanSort('abc')) && !!throws(() => cleanSort(10000)));

console.log('--- the PDF');
const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
ok('a PDF is accepted', throws(() => checkPdf(pdf)) === null);
ok('a Word file, a picture or an empty file is refused with a plain message', /not a PDF/.test(throws(() => checkPdf(Buffer.from('PK\u0003\u0004 docx'))) ?? '') && /not a PDF/.test(throws(() => checkPdf(Buffer.from('\u0089PNG\r\n'))) ?? '') && /not a PDF/.test(throws(() => checkPdf(Buffer.alloc(0))) ?? ''));
ok('a PDF over 15 MB is refused', /15 MB/.test(throws(() => checkPdf(Buffer.concat([pdf, Buffer.alloc(MAX_GUIDE_PDF)]))) ?? ''));
ok('the download name is made safe and ends in .pdf', safeName('How to send/an email?') === 'How to send_an email_.pdf' && safeName('guide.PDF') === 'guide.PDF' && safeName('') === 'guide.pdf' && !safeName('../../x').includes('/') && safeName('../../x').endsWith('.pdf'));

console.log(`\npassed: ${pass}   failed: ${fail}`);
process.exit(fail ? 1 : 0);
