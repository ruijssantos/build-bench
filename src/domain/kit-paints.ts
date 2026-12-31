import { gunzeColour, nearestTamiyaPaints, type ColourMatch } from "@/catalogue/colour-match";
import { acrylicTwin } from "@/catalogue/acrylic-twins";
import { getCataloguePaint } from "@/catalogue/paints";
import { foreignCodeInLabel } from "@/domain/kit-paint-extraction";
import { comparePaintCodes } from "@/domain/paint-code";

/**
 * Paints vs. the shelf — docs/PLAN.md §6 Phase 4a: four buckets, derived,
 * no new table. Pure — no I/O — so the detail page's Paints panel and any
 * future screen that wants the same view can share it.
 */

export interface OwnedPaintDisplay {
  code: string;
  name: string;
  hex: string;
}

export interface MissingPaintDisplay {
  code: string;
  name: string;
  hex: string;
}

/**
 * An LP (lacquer) or TS (spray) callout you don't own, whose X/XF twin — per
 * Tamiya's own LP compatibility chart (`catalogue/acrylic-twins.ts`) — is on
 * the shelf.
 *
 * Not Missing: there is nothing to buy. Not Owned either, because it isn't
 * the paint the manual printed, and the difference is worth seeing — it
 * thins differently, and Tamiya notes the colours "may vary slightly". It
 * does count towards being able to build the kit (`ReadinessCounts`).
 */
export interface EquivalentPaintDisplay {
  code: string;
  name: string;
  hex: string;
  /** The owned acrylic that stands in for it. */
  substitute: { code: string; name: string; hex: string };
}

export interface UnresolvedPaintDisplay {
  rawLabel: string;
  /**
   * Nearest Tamiya paints by colour distance, when the callout names a Gunze
   * code whose swatch we hold — empty otherwise, and empty when nothing is
   * close enough to be worth offering.
   *
   * A suggestion, and deliberately nothing more. These rows stay in
   * Unresolved and never count towards Owned or Missing: a published chart
   * row means somebody compared two paints and called them equivalent, while
   * this is the distance between two screen swatches. Promoting the second
   * into the first would be exactly the confident-wrong-answer failure the
   * rest of this area keeps producing (docs/PLAN.md §5.4, §7).
   */
  closest: ColourMatch[];
}

export interface PaintBuckets {
  owned: OwnedPaintDisplay[];
  missing: MissingPaintDisplay[];
  equivalents: EquivalentPaintDisplay[];
  unresolved: UnresolvedPaintDisplay[];
}

interface RequirementLike {
  rawLabel: string | null;
  paintCode: string | null;
  /** Set once the owner has dismissed this callout — see
   * `dismissPaintRequirement`. Dismissed rows leave the bucket entirely
   * rather than rendering greyed out: the point of dismissing is to stop
   * being told, and a struck-through row still takes up the space and the
   * attention that the count was measuring. */
  dismissedAt?: Date | null;
}

/** A code with no catalogue hit (discontinued, or a build spec ahead of the
 * committed catalogue) still needs somewhere to render — mono code, neutral
 * grey, not dropped. */
const FALLBACK_HEX = "#c7c9d1";

function describe(code: string): { code: string; name: string; hex: string } {
  const catalogue = getCataloguePaint(code);
  return { code, name: catalogue?.name ?? code, hex: catalogue?.hex ?? FALLBACK_HEX };
}

/** The owned X/XF jar that stands in for a paint you don't own, or null. The
 * one rule behind both the Equivalents bucket and how Paint sessions group
 * (`groupByOwnedJar`), so the two can't disagree on one page. */
export function ownedStandIn(paintCode: string, ownedCodes: ReadonlySet<string>): string | null {
  if (ownedCodes.has(paintCode)) return null;
  const acrylic = acrylicTwin(paintCode);
  return acrylic && ownedCodes.has(acrylic) ? acrylic : null;
}

/** Every code whose ownership `bucketPaintRequirements` needs to know: the
 * called-for codes, plus the acrylic twin of each LP/TS among them. A
 * caller that only checks the first set gets every one back as Missing. */
export function codesToCheckOnShelf(paintCodes: string[]): string[] {
  const codes = new Set(paintCodes);
  for (const code of paintCodes) {
    const acrylic = acrylicTwin(code);
    if (acrylic) codes.add(acrylic);
  }
  return [...codes];
}

/**
 * Buckets a kit's paint callouts against what's on the shelf. Distinct by
 * `paintCode` within owned/missing (one code, several shelf rows — a spray
 * can and the jar decanted from it — collapses to one chip, per §6) and by
 * `rawLabel` within unresolved (a manual repeating "MR.COLOR C8 SILVER" on
 * three parts is one thing to go look up, not three).
 */
export function bucketPaintRequirements(
  requirements: RequirementLike[],
  ownedCodes: ReadonlySet<string>,
): PaintBuckets {
  const owned = new Map<string, OwnedPaintDisplay>();
  const missing = new Map<string, MissingPaintDisplay>();
  const equivalents = new Map<string, EquivalentPaintDisplay>();
  const unresolvedSeen = new Set<string>();
  const unresolved: UnresolvedPaintDisplay[] = [];

  for (const req of requirements) {
    if (req.paintCode) {
      const display = describe(req.paintCode);
      const standIn = ownedStandIn(req.paintCode, ownedCodes);
      if (ownedCodes.has(req.paintCode)) {
        owned.set(req.paintCode, display);
      } else if (standIn) {
        equivalents.set(req.paintCode, { ...display, substitute: describe(standIn) });
      } else {
        missing.set(req.paintCode, display);
      }
    } else if (req.rawLabel && !req.dismissedAt && !unresolvedSeen.has(req.rawLabel)) {
      unresolvedSeen.add(req.rawLabel);
      const foreignCode = foreignCodeInLabel(req.rawLabel);
      const hex = foreignCode ? gunzeColour(foreignCode) : null;
      unresolved.push({
        rawLabel: req.rawLabel,
        closest: hex ? nearestTamiyaPaints(hex, ownedCodes) : [],
      });
    }
  }

  const byCode = (a: { code: string }, b: { code: string }) => comparePaintCodes(a.code, b.code);
  return {
    owned: [...owned.values()].sort(byCode),
    missing: [...missing.values()].sort(byCode),
    equivalents: [...equivalents.values()].sort(byCode),
    unresolved,
  };
}

/** A kit's paint readiness as counts — what the Stash and Wishlist grids'
 * aggregate query (`KitReadiness`, one row per kit) returns, and what
 * `ReadyLine` and the Dashboard's `isReadyToBuild` read. The detail page
 * shows the buckets themselves instead. */
export interface ReadinessCounts {
  ownedCount: number;
  /** Covered by an owned acrylic twin — see `EquivalentPaintDisplay`. On the
   * "have it" side of every total: a kit whose only gaps are these is ready
   * to build, and none of them is anything to buy. */
  equivalentCount: number;
  missingCount: number;
  unresolvedCount: number;
}

