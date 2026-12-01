import express, { Router } from 'express';
import cors from 'cors';
import { createHash, timingSafeEqual } from 'node:crypto';

// POST /cart-import   Abandoned carts straight from Cin7, with no Radar login.
//
// Cin7 has no API for abandoned carts, and its export only works while someone is logged in to Cin7. So the export is
// sent from the Cin7 page itself: a bookmark clicked on the Abandoned carts page, or a daily scheduled task doing the same.
// The page fetches Cin7's CSV and posts it here, with the header X-Cart-Import-Key (the CART_IMPORT_KEY variable).
// The body is the CSV as text, the same as the Import button. Re-sending the same export adds nothing new.
//
// It is mounted before the app-wide CORS rule, because the call comes from Cin7's site, not from Radar. Only Cin7's site
// may call it from a browser, and only for this one route. No cookies or Radar logins are used or accepted.
export const CIN7_ORIGIN = 'https://inventory.dearsystems.com';

const sha = (s: string) => createHash('sha256').update(s).digest();
// Compared through a hash so the time taken does not show how much of the key was right.
export const keyMatches = (given: unknown, want: string | undefined) =>
  !!want && typeof given === 'string' && given.length > 0 && timingSafeEqual(sha(given), sha(want));

type ImportResult = { error: string } | { linesInFile: number; newLines: number; alreadyHad: number; skipped: number };

// save is importCartsCsv (routes/Abandonedcarts.ts), passed in by index.ts so this file needs no database and can be tested on its own.
export function createCartImportRouter(opts: { save: (csv: string) => Promise<ImportResult>; key?: () => string | undefined }): Router {
  const key = opts.key ?? (() => process.env.CART_IMPORT_KEY);
  const save = opts.save;
  const router = Router();
  router.use(cors({ origin: CIN7_ORIGIN, methods: ['POST'], allowedHeaders: ['Content-Type', 'X-Cart-Import-Key'], credentials: false, maxAge: 86400 }));
  // The key is checked before the body is read, so a stranger cannot make the API read a 20 MB upload.
  const checkKey: express.RequestHandler = (req, res, next) => {
    if (!key()) return res.status(503).json({ error: 'Cart import is not set up. Add CART_IMPORT_KEY to the API.' });
    if (!keyMatches(req.headers['x-cart-import-key'], key())) return res.status(401).json({ error: 'Unauthorized' });
    next();
  };
  router.post('/', checkKey, express.text({ type: '*/*', limit: '20mb' }), async (req, res) => {
    try {
      const result = await save(String(req.body ?? ''));
      if ('error' in result) return res.status(400).json(result);
      console.log(`Cart import: ${result.newLines} new line(s), ${result.alreadyHad} already held, ${result.skipped} skipped.`);
      res.json(result);
    } catch (e) {
      console.error('Cart import failed:', e instanceof Error ? e.message : e);
      res.status(500).json({ error: 'Could not save the carts. Try again.' });
    }
  });
  return router;
}

