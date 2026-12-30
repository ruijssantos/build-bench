import { and, eq } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { connection } from "next/server";

import { db } from "@/db/client";
import { kitManual, kitPaintGuide, kitPaintRequirement } from "@/db/schema";

import { kitTag } from "./kits";

/**
 * `kit_manual` — docs/PLAN.md §3.2, §4.3. User-uploaded PDFs, never
 * auto-downloaded. Same two-layer shape as `./kits.ts`: `connection()` pins
 * reads to request time, `use cache` then makes a repeat visit free.
 */

export interface KitManualRow {
  id: number;
  kitId: number;
  blobUrl: string;
  filename: string | null;
  label: string | null;
  sizeBytes: number | null;
  pageCount: number | null;
  paintsExtractedAt: Date | null;
  /** `false` when the last extraction read a page window that didn't contain
   * the paint chart — the signal behind the "read the whole manual" offer. */
  paintChartFound: boolean | null;
  uploadedAt: Date | null;
}

export async function listKitManuals(kitId: number): Promise<KitManualRow[]> {
  await connection();
  return queryKitManuals(kitId);
}

async function queryKitManuals(kitId: number): Promise<KitManualRow[]> {
  "use cache";
  cacheLife("wishlist");
  cacheTag(kitTag(kitId));

  return db.select().from(kitManual).where(eq(kitManual.kitId, kitId)).orderBy(kitManual.uploadedAt);
}

/** Uncached — read immediately before a mutation (extract, delete), the same
 * reasoning as `kits.ts`'s `findKitById`. Scoped to `kitId` so one kit's
 * manual id can't be used to reach another kit's row. */
export async function findKitManualById(id: number, kitId: number): Promise<KitManualRow | undefined> {
  const rows = await db
    .select()
    .from(kitManual)
    .where(and(eq(kitManual.id, id), eq(kitManual.kitId, kitId)))
    .limit(1);
  return rows[0];
}

export interface CreateKitManualInput {
  kitId: number;
  blobUrl: string;
  filename: string | null;
  sizeBytes: number | null;
}

export async function createKitManual(input: CreateKitManualInput): Promise<number> {
  const rows = await db
    .insert(kitManual)
    .values({ ...input, uploadedAt: new Date() })
    .returning({ id: kitManual.id });
  return rows[0].id;
}

/**
 * Removes a manual, and the paint requirements and paint sessions read from it.
 *
 * Those go first: both tables' `manual_id` references
 * `kit_manual(id)` with `ON DELETE no action` (`drizzle/0000_init.sql`), so
 * deleting a manual that has ever been extracted would otherwise raise a
 * foreign-key violation and the trash button would do nothing. Dropping them
 * is also the right model rather than a concession to the constraint — those
 * rows are that manual's readings, and they have no meaning once it's gone.
 *
 * Three statements, no transaction (Neon HTTP has none — `scripts/migrate.mts`).
 * Requirements first means a failure part-way loses only the extraction, which
 * re-running "Extract paint list" rebuilds.
 */
export async function deleteKitManual(id: number, kitId: number): Promise<{ blobUrl: string } | null> {
  await db
    .delete(kitPaintRequirement)
    .where(and(eq(kitPaintRequirement.kitId, kitId), eq(kitPaintRequirement.manualId, id)));
  await db.delete(kitPaintGuide).where(and(eq(kitPaintGuide.kitId, kitId), eq(kitPaintGuide.manualId, id)));

  const rows = await db
    .delete(kitManual)
    .where(and(eq(kitManual.id, id), eq(kitManual.kitId, kitId)))
    .returning({ blobUrl: kitManual.blobUrl });
  return rows[0] ?? null;
}

/**
 * Stamped once extraction finishes writing `kit_paint_requirement` rows for
 * this manual — the detail page's "Extracted · <date>" line.
 *
 * `paintChartFound` records whether the pages extraction actually read
 * contained the kit's paint chart. `false` is what turns on the offer to read
 * the whole manual: extraction reads only the first few pages by default
 * (`DEFAULT_EXTRACT_PAGES`), and a boxing that prints its chart at the back
 * would otherwise come back as a short list with no indication anything was
 * missed.
 */
export async function markManualPaintsExtracted(
  id: number,
  kitId: number,
  paintChartFound: boolean,
): Promise<void> {
  await db
    .update(kitManual)
    .set({ paintsExtractedAt: new Date(), paintChartFound })
    .where(and(eq(kitManual.id, id), eq(kitManual.kitId, kitId)));
}

/** Written whenever extraction opens the PDF — it has to count the pages to
 * trim them anyway, so this costs nothing and lets the UI say how much of the
 * manual was read. */
export async function setManualPageCount(id: number, kitId: number, pageCount: number): Promise<void> {
  await db
    .update(kitManual)
    .set({ pageCount })
    .where(and(eq(kitManual.id, id), eq(kitManual.kitId, kitId)));
}
