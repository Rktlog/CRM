import { apiBlobUrl } from './api';

// The Manual: how-to guides as PDFs (Tools & Administration, and the Manual box on Trade Shows).
export type Guide = { id: string; section: string; title: string; summary: string | null; sort: number; fileName: string; sizeKb: number; updatedAt: string };
export type GuideList = { ready: boolean; sections: { key: string; label: string }[]; guides: Guide[] };
export const TRADE_SHOWS = 'tradeshows';

/** Opens a guide's PDF in a new tab. The tab is opened first, in the click, so the browser does not block it; the PDF needs sign-in, so it is fetched with the person's token. */
export async function openGuide(id: string): Promise<void> {
  const w = window.open('', '_blank');
  try {
    const url = await apiBlobUrl(`/manual/guides/${id}/pdf`);
    if (w) w.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  } catch (e) { w?.close(); throw e; }
}
