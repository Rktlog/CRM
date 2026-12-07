/**
 * Adds ONE standalone credit note from the old DEAR account to crm.standalone_credit_notes, so Sales Data takes it off that month.
 *
 * Why: before July 2025 the business used a different DEAR account. The history load brought across the credit notes that sit on an
 * order, but not standalone ones (a refund raised as its own sale). The credit note sync cannot reach the old account, so a standalone
 * note from it has to be added by hand. The figures come from the old account or the sales spreadsheet; they are typed on the command
 * line and never stored in this repository.
 *
 *   npx tsx scripts/add-old-dear-credit-note.ts --number CR00000 --day 2024-01-31 --goods 123.45 --customer "Shop name"
 *       preview: shows the shop it matched and the row it would add, writes nothing
 *   ... the same, plus --apply
 *       copies the table to a backup table first, then adds the row; stops if anything but exactly one row would change
 *
 * --goods is the credit note's product value ex GST and ex freight, as a positive number (Sales Data shows it as a negative sale).
 * --customer must match exactly one shop in Radar by name (the same name matching the credit note sync uses).
 * Optional: --tax and --total (default: 10% GST on the goods), --memo.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { normalize } from '../src/lib/normalize';

export type NoteArgs = { number: string; day: string; goods: number; tax: number; total: number; customer: string; memo: string; apply: boolean };

const cents = (n: number) => Math.round(n * 100) / 100;

/** Reads and checks the command line. Returns the problems instead of the note when anything is missing or wrong. */
export function parseArgs(argv: string[]): { note?: NoteArgs; problems: string[] } {
  const get = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1].trim() : undefined; };
  const problems: string[] = [];
  const number = (get('--number') ?? '').toUpperCase();
  const day = get('--day') ?? '';
  const goods = Number(get('--goods'));
  const customer = get('--customer') ?? '';
  if (!/^CR\d+$/.test(number)) problems.push('--number must be a credit note number such as CR00123');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(new Date(`${day}T00:00:00Z`).getTime())) problems.push('--day must be a date written YYYY-MM-DD');
  if (!(goods > 0)) problems.push('--goods must be a positive amount, ex GST');
  if (!customer) problems.push('--customer is required');
  const givenTax = get('--tax'), givenTotal = get('--total');
  if ((givenTax !== undefined && !(Number(givenTax) >= 0)) || (givenTotal !== undefined && !(Number(givenTotal) > 0))) problems.push('--tax and --total must be numbers');
  if (problems.length) return { problems };
  const tax = givenTax !== undefined ? Number(givenTax) : cents(goods * 0.1);
  const total = givenTotal !== undefined ? Number(givenTotal) : cents(goods + tax);
  const memo = get('--memo') ?? 'Added by hand from the old DEAR account: the credit note sync cannot read it.';
  return { note: { number, day, goods: cents(goods), tax: cents(tax), total: cents(total), customer, memo, apply: argv.includes('--apply') }, problems };
}

async function main() {
  const { note, problems } = parseArgs(process.argv.slice(2));
  if (!note) {
    console.error(problems.map(p => '  ' + p).join('\n'));
    console.error('\nUsage: npx tsx scripts/add-old-dear-credit-note.ts --number CR00000 --day YYYY-MM-DD --goods 0.00 --customer "Shop name" [--apply]');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    // The shop: exactly one, by the same name matching the sync uses.
    const shops = (await prisma.$queryRaw<{ id: string; name: string }[]>`select id::text as id, name from crm.accounts`)
      .filter(a => normalize(a.name) === normalize(note.customer));
    if (shops.length !== 1) {
      console.error(`Stopped: "${note.customer}" matches ${shops.length} shops in Radar (it must match exactly one). Nothing was written.`);
      for (const s of shops) console.error(`  ${s.name}  ${s.id}`);
      process.exit(1);
    }
    const shop = shops[0];

    // Not already counted: neither as a standalone note nor on an order.
    const [{ standalone }] = await prisma.$queryRaw<{ standalone: number }[]>`
      select count(*)::int as standalone from crm.standalone_credit_notes where upper(credit_note_number) = ${note.number}`;
    const [{ onOrder }] = await prisma.$queryRaw<{ onOrder: number }[]>`
      select count(*)::int as "onOrder" from crm.quotes q, jsonb_array_elements(coalesce(q.credit_notes, '[]'::jsonb)) c where upper(c->>'number') = ${note.number}`;
    if (standalone || onOrder) {
      console.error(`Stopped: ${note.number} is already in Radar (${standalone} standalone, ${onOrder} on an order). Nothing was written.`);
      process.exit(1);
    }

    const saleId = `old-dear:${note.number}`;   // there is no sale id the sync could ever use, so this cannot clash with one
    console.log(`Would add ${note.number} on ${note.day} for ${shop.name}: goods ${note.goods.toFixed(2)} ex GST (tax ${note.tax.toFixed(2)}, total ${note.total.toFixed(2)}).`);
    console.log(`Sales Data for ${note.day.slice(0, 7)} goes down by ${note.goods.toFixed(2)}.`);
    if (!note.apply) { console.log('\nPreview only: nothing was written. Run again with --apply to add it.'); return; }

    const backup = `standalone_credit_notes_backup_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
    await prisma.$executeRawUnsafe(`create table if not exists crm.${backup} as table crm.standalone_credit_notes`);
    console.log(`Backup: crm.${backup}`);

    await prisma.$transaction(async tx => {
      const [{ before }] = await tx.$queryRaw<{ before: number }[]>`select count(*)::int as before from crm.standalone_credit_notes`;
      const added = await tx.$executeRaw`
        insert into crm.standalone_credit_notes (dear_sale_id, sale_number, credit_note_number, note_day, status, goods, charges, tax, total, memo, customer_name, dear_customer_id, account_id, dear_updated, synced_at)
        values (${saleId}, ${note.number}, ${note.number}, ${note.day}::date, 'AUTHORISED', ${note.goods}, 0, ${note.tax}, ${note.total}, ${note.memo}, ${shop.name}, null, ${shop.id}::uuid, null, now())`;
      const [{ after }] = await tx.$queryRaw<{ after: number }[]>`select count(*)::int as after from crm.standalone_credit_notes`;
      if (added !== 1 || after !== before + 1) throw new Error(`expected exactly 1 new row, got ${added} (table ${before} -> ${after}); rolled back`);
    });
    console.log(`Added ${note.number}. Sales Data shows it from the next page load.`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
