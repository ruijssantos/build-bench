import { setManualPageCount, type KitManualRow } from "@/db/repositories/kit-manuals";
import { MAX_MANUAL_UPLOAD_BYTES } from "@/domain/kit-manual";
import { readCapped, safeFetch } from "@/lib/box-art";
import { firstPages, type TrimmedPdf } from "@/lib/pdf-pages";
import type { Result } from "@/lib/result";

const FETCH_TIMEOUT_MS = 20_000;

/**
 * A stored manual's first `maxPages` pages, ready to send to Claude — or the
 * reason it can't be. Shared by both things that read a manual: the paint
 * list (`/api/kits/extract`) and the paint sessions (`paint-sessions-run.ts`).
 */
export async function loadManualPdf(manual: KitManualRow, maxPages: number): Promise<Result<{ pdf: TrimmedPdf }>> {
  if (manual.sizeBytes && manual.sizeBytes > MAX_MANUAL_UPLOAD_BYTES) {
    return {
      ok: false,
      error: `This manual is ${(manual.sizeBytes / (1024 * 1024)).toFixed(1)} MB, over the ${MAX_MANUAL_UPLOAD_BYTES / (1024 * 1024)} MB storage limit — it shouldn't be possible to have uploaded it. Re-upload it and try again.`,
    };
  }

  const fetched = await safeFetch(manual.blobUrl, "application/pdf", FETCH_TIMEOUT_MS);
  if (!fetched) return { ok: false, error: "Couldn't reach the stored manual — try again." };

  // Checked before the body is read, the same as every other `safeFetch`
  // caller in `box-art.ts`: `safeFetch` hands back whatever the host answered,
  // status and all. Without this, a 404 or 403 from Blob (a deleted object, a
  // store that lost its token) would have its HTML error page posted to the
  // model as `application/pdf` — burning a paid call to learn nothing, and
  // reporting the generic failure rather than the real one.
  if (!fetched.response.ok) {
    await fetched.response.body?.cancel();
    console.error(`[manual-pdf] fetch failed: HTTP ${fetched.response.status} for manual ${manual.id}`);
    return {
      ok: false,
      error: `Couldn't read the stored manual — storage answered HTTP ${fetched.response.status}. If it was removed, re-upload it.`,
    };
  }
  const bytes = await readCapped(fetched.response, MAX_MANUAL_UPLOAD_BYTES);
  if (!bytes) return { ok: false, error: "Couldn't read the stored manual — try again." };

  const pdf = await firstPages(bytes, maxPages);
  if (!pdf) {
    return { ok: false, error: "That file couldn't be read as a PDF — it may be password-protected or damaged." };
  }
  // Recorded so the row knows how long the manual is and the UI can say "the
  // first 5 of 24" instead of leaving the window invisible.
  if (pdf.totalPages !== manual.pageCount) await setManualPageCount(manual.id, manual.kitId, pdf.totalPages);

  return { ok: true, pdf };
}
