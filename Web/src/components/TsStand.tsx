import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api';
import type { ShowLists } from '../lib/tradeshow';
import TsShowList from './TsShowLists';

// The two SKU lists for a show, both filled from an Excel sheet: the range on the stand (the exact products on display; they get the "On the stand"
// label and are what the Show range opens on) and the products not for this show. Managers set them; reps see how many are on the stand.
// Until sql/tradeshow-sku-lists.sql has been run, nothing is shown.
export default function TsStand({ showId, isManager }: { showId: string; isManager: boolean }) {
  const [lists, setLists] = useState<ShowLists | null>(null);
  const load = () => apiGet(`/tradeshow/shows/${showId}/lists`, { fresh: true }).then(setLists).catch(() => setLists(null));
  useEffect(() => { void load(); }, [showId]);
  if (!lists?.ready) return null;
  return (
    <div style={{ margin: '0 0 14px', fontSize: 14 }}>
      {isManager
        ? <>
            <TsShowList showId={showId} kind="stand" title="Range on the stand" count={lists.stand} onChanged={load} blurb="These are the products on display. They get the On the stand label, and the Show range opens on them." />
            <TsShowList showId={showId} kind="hidden" title="Not for this show" count={lists.hidden} onChanged={load} blurb="These products are left out of this show's Show range, order search and assistant. Other shows are not changed." />
          </>
        : lists.stand > 0 && <div><b>Range on the stand:</b> {lists.stand} {lists.stand === 1 ? 'product' : 'products'}</div>}
    </div>
  );
}
