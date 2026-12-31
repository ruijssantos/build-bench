import { z } from "zod";

import { getCataloguePaint } from "@/catalogue/paints";
import { resolvePaintCode } from "@/domain/kit-paint-extraction";
import { ownedStandIn } from "@/domain/kit-paints";

/**
 * Paint sessions — a manual's callouts turned inside out. docs/PLAN.md §5.5.
 * Pure: no I/O.
 *
 * A manual is ordered by assembly step, so one colour is scattered over a
 * dozen of them. At the bench it's the other way round: with X-18 in the cup,
 * the question is every part that takes X-18. So this groups parts by paint —
 * one session per colour — with the step each part comes from, how much of it
 * is covered, and what gets brushed on afterwards.
 */

// ---------------------------------------------------------------------------
// The wire schema
// ---------------------------------------------------------------------------

/** Loose on the wire and coerced after (§7 rule 3): `coverage` is a plain
 * string, so an off-list word costs a label rather than a paid run. */
const applicationShape = {
  part: z.string().describe("Part numbers as printed, plus what they are, e.g. 'C10, C11 (rear wishbones)' or 'Rim of A12'"),
  step: z.string().describe("Assembly step number, or a range or list: '8', '13–14', '8, 12'"),
  coverage: z.string().describe("full, base, inside or detail"),
  area: z.string().nullable().describe("Which face or area, when it isn't the whole part, e.g. 'outer face'; otherwise null"),
};

export const PaintSessionsSchema = z.object({
  sessions: z.array(
    z.object({
      paint: z.string().describe("The paint exactly as printed, e.g. 'X-11 Chrome Silver'"),
      codeGuess: z.string().nullable().describe("Just the paint's code, e.g. 'X-11'; null if none is printed"),
      note: z.string().nullable().describe("One sentence that applies to the whole session, or null"),
      rows: z.array(
        z.object({
          ...applicationShape,
          thenBrush: z.string().nullable().describe("What to do to this part after this colour, or null"),
        }),
      ),
    }),
  ),
  mixes: z.array(
    z.object({ mix: z.string().describe("The formula, e.g. 'XF-18 + X-22 (1:1)'"), ...applicationShape }),
  ),
  bareMetal: z.array(z.object({ part: z.string(), step: z.string() })),
});

export type RawPaintSessions = z.infer<typeof PaintSessionsSchema>;

// ---------------------------------------------------------------------------
// What is stored
// ---------------------------------------------------------------------------

/** Biggest area first — the order a session is worked in, and the row order. */
const COVERAGES = ["full", "base", "inside", "detail"] as const;
export type Coverage = (typeof COVERAGES)[number];

export interface PaintApplication {
  part: string;
  step: string;
  coverage: Coverage;
  area: string | null;
}

export interface SessionRow extends PaintApplication {
  thenBrush: string | null;
}

export interface PaintSession {
  /** Resolved the same way the paint list's codes are; null when it can't be. */
  paintCode: string | null;
  /** As printed — the heading when there's no code to name it by. */
  label: string;
  note: string | null;
  rows: SessionRow[];
}

export interface PaintGuide {
  sessions: PaintSession[];
  mixes: Array<PaintApplication & { mix: string }>;
  bareMetal: Array<{ part: string; step: string }>;
}

function text(raw: string | null | undefined, max: number): string | null {
  const trimmed = raw?.trim();
  // A model filling the artifact's own "nothing here" dash is still nothing.
  return !trimmed || /^[-–—]$/.test(trimmed) ? null : trimmed.slice(0, max);
}

/** An unknown word reads as `detail`: the answer that sends someone back to
 * the manual with a brush, not one that has them spray a whole part. */
function coerceCoverage(raw: string): Coverage {
  const value = raw.trim().toLowerCase();
  return COVERAGES.find((coverage) => value.startsWith(coverage)) ?? "detail";
}

function normalizeApplication(raw: {
  part: string;
  step: string;
  coverage: string;
  area: string | null;
}): PaintApplication | null {
  const part = text(raw.part, 200);
  if (!part) return null;
  return {
    part,
    step: (text(raw.step, 40) ?? "").replace(/^steps?\s+/i, ""),
    coverage: coerceCoverage(raw.coverage),
    area: text(raw.area, 80),
  };
}

function firstStep(step: string): number {
  const match = /\d+/.exec(step);
  return match ? Number(match[0]) : Number.MAX_SAFE_INTEGER;
}

function byCoverageThenStep(a: PaintApplication, b: PaintApplication): number {
  return COVERAGES.indexOf(a.coverage) - COVERAGES.indexOf(b.coverage) || firstStep(a.step) - firstStep(b.step);
}

const present = <T>(value: T | null): value is T => value !== null;

/**
 * The model's answer, as stored. Codes are resolved here against the real
 * catalogue rather than trusted, and two callouts that come out as the same
 * bottle ("C33" and "H12" are both XF-1) become one session. Sessions keep
 * the model's order, which is painting order: small parts first, body last.
 */
export function normalizePaintSessions(raw: RawPaintSessions): PaintGuide {
  const sessions = new Map<string, PaintSession>();

  for (const entry of raw.sessions) {
    const label = text(entry.paint, 200);
    if (!label) continue;
    const rows = entry.rows
      .map((row): SessionRow | null => {
        const application = normalizeApplication(row);
        return application && { ...application, thenBrush: text(row.thenBrush, 300) };
      })
      .filter(present);
    if (rows.length === 0) continue;

    const paintCode = resolvePaintCode(label, entry.codeGuess);
    const key = paintCode ?? label.toLowerCase();
    const note = text(entry.note, 400);
    const existing = sessions.get(key);
    if (existing) {
      existing.rows.push(...rows);
      existing.note = [existing.note, note].filter(Boolean).join(" ") || null;
    } else {
      sessions.set(key, { paintCode, label, note, rows });
    }
  }

  return {
    sessions: [...sessions.values()].map((session) => ({ ...session, rows: session.rows.sort(byCoverageThenStep) })),
    mixes: raw.mixes
      .map((row) => {
        const mix = text(row.mix, 120);
        const application = normalizeApplication(row);
        return mix && application ? { mix, ...application } : null;
      })
      .filter(present),
    bareMetal: raw.bareMetal
      .map((row) => {
        const part = text(row.part, 200);
        return part ? { part, step: text(row.step, 40) ?? "" } : null;
      })
      .filter(present),
  };
}

export function isEmptyGuide(guide: PaintGuide): boolean {
  return guide.sessions.length + guide.mixes.length + guide.bareMetal.length === 0;
}

// ---------------------------------------------------------------------------
// Against the shelf
// ---------------------------------------------------------------------------

export interface ShelfSessionRow extends SessionRow {
  /** The code the manual prints, when this part was moved in from another
   * paint's session; otherwise null. */
  movedFrom: string | null;
}

/** A session as it's painted from your shelf, rather than as printed. */
export interface ShelfSession extends PaintSession {
  rows: ShelfSessionRow[];
}

const LACQUER_OR_SPRAY = /\b(?:LP|TS)-\d+\b/g;

/** Every paint a guide's sessions name, for the shelf lookup
 * `groupByOwnedJar` needs (by way of `codesToCheckOnShelf`). */
export function codesInSessions(sessions: PaintSession[]): string[] {
  return [
    ...new Set(
      sessions.flatMap((session) => [
        ...(session.paintCode ? [session.paintCode] : []),
        ...session.rows.flatMap((row) => row.thenBrush?.match(LACQUER_OR_SPRAY) ?? []),
      ]),
    ),
  ];
}

/** "LP-8 Pure Yellow (C)" → "X-8 (C)". The printed name goes with its code:
 * "X-8 Pure Yellow" isn't a paint. */
function nameOwnedJars(instruction: string, ownedCodes: ReadonlySet<string>): string {
  let result = instruction;
  for (const code of new Set(instruction.match(LACQUER_OR_SPRAY))) {
    const jar = ownedStandIn(code, ownedCodes);
    if (!jar) continue;
    const name = getCataloguePaint(code)?.name.replace(/[^\w\s-]/g, "\\$&");
    result = result.replace(new RegExp(`\\b${code}\\b${name ? `(?: ${name}\\b)?` : ""}`, "gi"), jar);
  }
  return result;
}

/**
 * Sessions merged by the jar that will actually be opened: a TS-29 callout
 * joins X-18 when X-18 is on the shelf and TS-29 isn't. Decided on read, like
 * the Equivalents bucket, and never stored — the guide keeps what the manual
 * printed, so buying the can splits the session out again with no re-run.
 * Mixes are left alone: a formula is written for the paints it names.
 */
export function groupByOwnedJar(sessions: PaintSession[], ownedCodes: ReadonlySet<string>): ShelfSession[] {
  const grouped = new Map<string, ShelfSession & { ownLabel: boolean }>();

  for (const session of sessions) {
    const jar = session.paintCode ? ownedStandIn(session.paintCode, ownedCodes) : null;
    const paintCode = jar ?? session.paintCode;
    const key = paintCode ?? session.label.toLowerCase();
    const rows = session.rows.map((row) => ({
      ...row,
      thenBrush: row.thenBrush && nameOwnedJars(row.thenBrush, ownedCodes),
      movedFrom: jar ? session.paintCode : null,
    }));

    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, { paintCode, label: session.label, note: session.note, rows, ownLabel: !jar });
      continue;
    }
    existing.rows.push(...rows);
    existing.note = [existing.note, session.note].filter(Boolean).join(" ") || null;
    // The jar's own callout names the session, whichever came first.
    if (!jar && !existing.ownLabel) {
      existing.label = session.label;
      existing.ownLabel = true;
    }
  }

  return [...grouped.values()].map(({ paintCode, label, note, rows }) => ({
    paintCode,
    label,
    note,
    rows: rows.sort(byCoverageThenStep),
  }));
}

/** The other codes a session covers, for its heading: ["TS-29"]. */
export function movedCodes(session: ShelfSession): string[] {
  return [...new Set(session.rows.map((row) => row.movedFrom).filter(present))];
}

// ---------------------------------------------------------------------------
// How it reads
// ---------------------------------------------------------------------------

/**
 * A colour that only ever touches small areas isn't worth its own session —
 * nobody loads an airbrush for one switch — so those are pulled together into
 * one brush sitting at the end. Anything sprayed keeps its own table, however
 * few parts it has: a body colour is often a single row.
 */
export function splitSmallColours<T extends PaintSession>(sessions: T[]): { main: T[]; small: T[] } {
  const isSmall = (session: T) => session.rows.every((row) => row.coverage === "detail");
  return { main: sessions.filter((s) => !isSmall(s)), small: sessions.filter(isSmall) };
}

const FALLBACK_HEX = "#c7c9d1";

/** The heading for a session: the bottle to reach for, and — when the manual
 * prints another brand — what it's called on the page. */
export function describeSession(session: PaintSession): { title: string; hex: string; printedAs: string | null } {
  const paint = session.paintCode ? getCataloguePaint(session.paintCode) : undefined;
  if (!paint) return { title: session.label, hex: FALLBACK_HEX, printedAs: null };
  const printed = session.label.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const samePaint = printed.includes(paint.code.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  return { title: `${paint.code} ${paint.name}`, hex: paint.hex, printedAs: samePaint ? null : session.label };
}

const COVERAGE_LABEL: Record<Coverage, string> = { full: "Full", base: "Base", inside: "Inside", detail: "Detail" };

export function coverageLabel(row: PaintApplication): string {
  return row.area ? `${COVERAGE_LABEL[row.coverage]} (${row.area})` : COVERAGE_LABEL[row.coverage];
}

/** "2 full · 1 detail" — enough, on a closed session, to tell a spray
 * session from a few touches with a brush. */
export function coverageSummary(rows: PaintApplication[]): string {
  return COVERAGES.map((coverage) => ({ coverage, count: rows.filter((row) => row.coverage === coverage).length }))
    .filter(({ count }) => count > 0)
    .map(({ coverage, count }) => `${count} ${coverage}`)
    .join(" · ");
}

/** Splits "Damper bodies on C10, C11" so the part numbers can be set bold —
 * they're what you look for on the sprue. A paint code never matches: those
 * carry a hyphen. */
export function splitPartNumbers(part: string): Array<{ text: string; isNumber: boolean }> {
  return part
    .split(/(?<![\w-])([A-Z]\d{1,3})(?![\w-])/)
    .map((piece, i) => ({ text: piece, isNumber: i % 2 === 1 }))
    .filter((piece) => piece.text !== "");
}

// ---------------------------------------------------------------------------
// A run in progress
// ---------------------------------------------------------------------------

/** What a run was billed for. Raw counts, not dollars, so a price change
 * re-prices history. */
export interface GuideUsage {
  inputTokens: number;
  outputTokens: number;
}

/** US dollars per million tokens for the model in `lib/paint-sessions-run.ts`
 * — update the two together. */
const PRICE = { inputPerMTok: 5, outputPerMTok: 25 };

export function formatGuideCost(usage: GuideUsage): string {
  const usd = (usage.inputTokens * PRICE.inputPerMTok + usage.outputTokens * PRICE.outputPerMTok) / 1_000_000;
  return usd < 0.01 ? "under $0.01" : `$${usd.toFixed(2)}`;
}

/**
 * How long a run may stay "running" before it's presumed dead. It lives in
 * one function invocation capped at 300s, and records its own failure before
 * that — so a row still running past this was killed and will never finish.
 */
export const GUIDE_STALLED_AFTER_MS = 6 * 60_000;

export type GuideRunState = { state: "idle" } | { state: "running" } | { state: "failed"; error: string };

export function guideRunState(
  row: { status: string; error: string | null; startedAt: Date } | undefined,
  now: Date,
): GuideRunState {
  if (row?.status === "running") {
    return now.getTime() - row.startedAt.getTime() < GUIDE_STALLED_AFTER_MS
      ? { state: "running" }
      : { state: "failed", error: "That run stopped before it finished — the server ran out of time." };
  }
  if (row?.status === "failed") return { state: "failed", error: row.error ?? "That run failed." };
  return { state: "idle" };
}
