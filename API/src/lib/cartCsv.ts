// Reading Cin7's B2B portal Abandoned Carts CSV export. No database here, so it can be tested on its own.
// Used by the Import button (routes/Abandonedcarts.ts) and by /cart-import (routes/cartImport.ts).

export const EXPECTED_COLUMNS = ['AbandonedDateTime', 'Product', 'Quantity', 'Price', 'Total', 'Contact', 'Email'];

// ---------- CSV parsing ----------
// Cin7's export quotes fields that contain commas, but leaves inch marks
// unquoted mid-field (`Miffy - 23 cm - 9"`). A quote only opens a quoted
// field when it's the first character of the field, which handles both.
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') inQuotes = false;
      else field += c;
      continue;
    }
    if (c === '"' && fieldStart) { inQuotes = true; fieldStart = false; continue; }
    if (c === ',') { row.push(field); field = ''; fieldStart = true; continue; }
    if (c === '\r') continue;
    if (c === '\n') {
      row.push(field);
      if (row.some(f => f !== '')) rows.push(row);
      row = []; field = ''; fieldStart = true;
      continue;
    }
    field += c;
    fieldStart = false;
  }
  row.push(field);
  if (row.some(f => f !== '')) rows.push(row);
  return rows;
}

// Cin7 exports "2025/07/23 01:04" in the account's local time (Melbourne).
// Convert to a real UTC instant, daylight saving included, so carts line
// up with order dates.
export function melbourneToUtc(text: string): Date | null {
  const m = text.trim().match(/^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asIfUtc = Date.UTC(y, mo - 1, d, h, mi);
  const offsetAt = (t: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Australia/Melbourne', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(new Date(t));
    const get = (type: string) => Number(parts.find(p => p.type === type)!.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - t;
  };
  // Two passes settle the offset correctly around daylight-saving changes.
  let utc = asIfUtc - offsetAt(asIfUtc);
  utc = asIfUtc - offsetAt(utc);
  return new Date(utc);
}

// ---------- Reading the export ----------
// Turns the CSV text into cart lines. Pure (no database), so it can be tested.
export type CartLineIn = { abandonedAt: Date; contact: string; email: string; productName: string; quantity: number; price: number; total: number };
export function cartLinesFromCsv(text: string): { error: string } | { data: CartLineIn[]; skipped: number } {
  const rows = parseCsv(String(text ?? '').replace(/^\uFEFF/, ''));
  if (rows.length < 2) return { error: 'The file is empty.' };

  const header = rows[0].map(h => h.trim());
  const col = Object.fromEntries(EXPECTED_COLUMNS.map(c => [c, header.indexOf(c)]));
  const missing = EXPECTED_COLUMNS.filter(c => col[c] < 0);
  if (missing.length) return { error: `This doesn't look like Cin7's Abandoned Carts export. Missing: ${missing.join(', ')}` };

  const data: CartLineIn[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const abandonedAt = melbourneToUtc(r[col.AbandonedDateTime] ?? '');
    const email = (r[col.Email] ?? '').trim().toLowerCase();
    const productName = (r[col.Product] ?? '').trim();
    if (!abandonedAt || !email || !productName) { skipped++; continue; }
    data.push({
      abandonedAt,
      contact: (r[col.Contact] ?? '').trim(),
      email,
      productName,
      quantity: Number(r[col.Quantity]) || 0,
      price: Number(r[col.Price]) || 0,
      total: Number(r[col.Total]) || 0,
    });
  }
  return { data, skipped };
}

