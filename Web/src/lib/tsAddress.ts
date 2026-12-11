// A delivery address is saved as one line (DEAR's own style): "Business, Street (Contact 0400 000 000), Suburb, STATE, 3000".
// The order page edits it as separate boxes. These two turn one into the other.
export type AddressBoxes = { business: string; street: string; contact: string; suburb: string; state: string; postcode: string; country: string };
export const EMPTY_ADDRESS: AddressBoxes = { business: '', street: '', contact: '', suburb: '', state: '', postcode: '', country: 'Australia' };
export const AU_STATES = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'];
const clean = (s: string) => s.replace(/[,\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();

/** The one-line address, or null when street, suburb, state and postcode are not all filled in (an Australian address ends with the postcode). */
export function composeAddress(a: AddressBoxes): string | null {
  const [business, street, contact, suburb, state, postcode, country] = [a.business, a.street, a.contact, a.suburb, a.state, a.postcode, a.country].map(clean);
  if (!street || !suburb || !state || !postcode) return null;
  const abroad = !!country && country.toLowerCase() !== 'australia';
  return [business, contact ? `${street} (Contact ${contact})` : street, suburb, abroad ? state : state.toUpperCase(), postcode, abroad ? country : ''].filter(Boolean).join(', ');
}
/** What is missing, in plain words, or null if the address is complete. */
export function addressProblem(a: AddressBoxes): string | null {
  const need = [['street', a.street], ['suburb', a.suburb], ['state', a.state], ['postcode', a.postcode]].filter(([, v]) => !clean(v)).map(([k]) => k);
  if (need.length) return `Add the ${need.join(', ')} for the delivery address.`;
  if ((!a.country.trim() || a.country.trim().toLowerCase() === 'australia') && !/^\d{4}$/.test(clean(a.postcode))) return 'The postcode must be 4 digits.';
  return null;
}
/** Splits a saved one-line address into the boxes. If it does not look like the usual style, the whole line goes in Street so nothing is lost. */
export function parseAddress(line: string | null | undefined): AddressBoxes {
  const s = String(line ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return { ...EMPTY_ADDRESS };
  const m = s.match(/^(.*?)(?:\s*\(Contact ([^)]*)\))?,\s*([^,]+),\s*(ACT|NSW|NT|QLD|SA|TAS|VIC|WA)\b,?\s*(\d{4})(?:,\s*([^,]+))?$/i);
  if (!m) return { ...EMPTY_ADDRESS, street: s };
  const head = m[1]!.trim(), cut = head.indexOf(',');
  return { business: cut > 0 ? head.slice(0, cut).trim() : '', street: cut > 0 ? head.slice(cut + 1).trim() : head, contact: (m[2] ?? '').trim(), suburb: m[3]!.trim(), state: m[4]!.toUpperCase(), postcode: m[5]!, country: (m[6] ?? 'Australia').trim() };
}
