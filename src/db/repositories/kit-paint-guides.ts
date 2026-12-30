import { and, eq, lt, ne, or } from "drizzle-orm";
import { connection } from "next/server";

import { db } from "@/db/client";
import { kitPaintGuide } from "@/db/schema";
import { GUIDE_STALLED_AFTER_MS, type GuideUsage, type PaintGuide } from "@/domain/paint-sessions";

/**
 * `kit_paint_guide` — one manual's paint sessions, and the run that makes
 * them. docs/PLAN.md §5.5.
 *
 * One row per manual, holding both the last good guide and the state of the
 * latest run, so a rebuild that fails leaves the guide it was replacing.
 *
 * Uncached, unlike the other kit repositories: the page polls it while a run
 * is going, and it is one small read.
 */

export interface PaintGuideRow {
  id: number;
  kitId: number;
  manualId: number;
  status: string;
  error: string | null;
  guide: PaintGuide | null;
  usage: GuideUsage | null;
  startedAt: Date;
  builtAt: Date | null;
}

export async function listKitPaintGuides(kitId: number): Promise<PaintGuideRow[]> {
  await connection();
  return db.select().from(kitPaintGuide).where(eq(kitPaintGuide.kitId, kitId));
}

export async function findPaintGuide(manualId: number, kitId: number): Promise<PaintGuideRow | undefined> {
  const rows = await db
    .select()
    .from(kitPaintGuide)
    .where(and(eq(kitPaintGuide.manualId, manualId), eq(kitPaintGuide.kitId, kitId)))
    .limit(1);
  return rows[0];
}

/**
 * Marks a manual's run as started, or returns false when one is already
 * going. A single statement, so two tabs can't both start — and pay for — the
 * same run; a run past the stall limit is dead and can be taken over.
 */
export async function claimPaintGuideRun(manualId: number, kitId: number): Promise<boolean> {
  const now = new Date();
  const started = { status: "running", error: null, startedAt: now };
  const rows = await db
    .insert(kitPaintGuide)
    .values({ manualId, kitId, ...started })
    .onConflictDoUpdate({
      target: kitPaintGuide.manualId,
      set: started,
      setWhere: or(
        ne(kitPaintGuide.status, "running"),
        lt(kitPaintGuide.startedAt, new Date(now.getTime() - GUIDE_STALLED_AFTER_MS)),
      ),
    })
    .returning({ id: kitPaintGuide.id });
  return rows.length > 0;
}

/** Returns false when the row has gone — the manual was removed mid-run. */
export async function savePaintGuide(manualId: number, guide: PaintGuide, usage: GuideUsage): Promise<boolean> {
  const rows = await db
    .update(kitPaintGuide)
    .set({ status: "done", error: null, guide, usage, builtAt: new Date() })
    .where(eq(kitPaintGuide.manualId, manualId))
    .returning({ id: kitPaintGuide.id });
  return rows.length > 0;
}

/** Records why a run failed. The previous guide, if any, stays. */
export async function failPaintGuide(manualId: number, error: string): Promise<void> {
  await db.update(kitPaintGuide).set({ status: "failed", error }).where(eq(kitPaintGuide.manualId, manualId));
}
