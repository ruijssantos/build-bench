import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { codesToCheckOnShelf } from "@/domain/kit-paints";
import {
  codesInSessions,
  coverageLabel,
  coverageSummary,
  describeSession,
  GUIDE_STALLED_AFTER_MS,
  groupByOwnedJar,
  guideRunState,
  isEmptyGuide,
  movedCodes,
  normalizePaintSessions,
  splitPartNumbers,
  splitSmallColours,
  type RawPaintSessions,
} from "@/domain/paint-sessions";

type RawRow = RawPaintSessions["sessions"][number]["rows"][number];

const row = (part: string, step: string, coverage: string, extra: Partial<RawRow> = {}): RawRow => ({
  part,
  step,
  coverage,
  area: null,
  thenBrush: null,
  ...extra,
});

const session = (paint: string, rows: RawRow[], codeGuess: string | null = null) => ({ paint, codeGuess, note: null, rows });

const guide = (raw: Partial<RawPaintSessions>) =>
  normalizePaintSessions({ sessions: [], mixes: [], bareMetal: [], ...raw });

describe("normalizePaintSessions", () => {
  test("rows run from the biggest area to the smallest, then by step", () => {
    const { sessions } = guide({
      sessions: [
        session("X-11 Chrome Silver", [
          row("Cap on C6", "8", "Detail"),
          row("A20, A21", "21", "Base"),
          row("C10, C11", "8", "base"),
          row("B3", "Step 10", "Full"),
          row("Front cowling", "17", "inside"),
        ]),
      ],
    });
    assert.equal(sessions[0]?.paintCode, "X-11");
    assert.deepEqual(
      sessions[0]?.rows.map((r) => [r.part, r.step, r.coverage]),
      [
        ["B3", "10", "full"],
        ["C10, C11", "8", "base"],
        ["A20, A21", "21", "base"],
        ["Front cowling", "17", "inside"],
        ["Cap on C6", "8", "detail"],
      ],
    );
  });

  test("two callouts for the same bottle are one session", () => {
    const { sessions } = guide({
      sessions: [session("C33 Flat Black", [row("A1", "1", "full")]), session("XF-1 Flat Black", [row("A2", "2", "full")])],
    });
    assert.equal(sessions.length, 1);
    assert.deepEqual(sessions[0]?.rows.map((r) => r.part), ["A1", "A2"]);
  });

  test("a paint that can't be resolved keeps its printed name", () => {
    const { sessions } = guide({ sessions: [session("Gunmetal", [row("A1", "1", "full")])] });
    assert.equal(sessions[0]?.paintCode, null);
    assert.equal(describeSession(sessions[0]!).title, "Gunmetal");
  });

  test("an off-list coverage word reads as detail, never as a full spray", () => {
    const { sessions } = guide({ sessions: [session("X-7 Red", [row("A1", "1", "partial")])] });
    assert.equal(sessions[0]?.rows[0]?.coverage, "detail");
  });

  test("blank parts, empty sessions and a lone dash are nothing", () => {
    const result = guide({
      sessions: [session("X-7 Red", [row("  ", "1", "full")]), session("X-1 Black", [row("A5", "13", "full", { thenBrush: "—" })])],
      mixes: [{ mix: "", part: "B19", step: "8", coverage: "full", area: null }],
    });
    assert.deepEqual(result.sessions.map((s) => s.paintCode), ["X-1"]);
    assert.equal(result.sessions[0]?.rows[0]?.thenBrush, null);
    assert.equal(result.mixes.length, 0);
    assert.equal(isEmptyGuide(result), false);
    assert.equal(isEmptyGuide(guide({})), true);
  });
});

describe("groupByOwnedJar", () => {
  const { sessions } = guide({
    sessions: [
      session("X-18 Semi Gloss Black", [row("A7", "14", "full"), row("D4", "18", "detail")]),
      session("TS-29 / LP-5 Semi-gloss Black", [row("A9", "21", "full", { thenBrush: "Edge LP-8 Pure Yellow, face LP-70" })], "TS-29"),
      session("LP-8 Pure Yellow", [row("Mirror", "19", "detail")]),
    ],
  });
  const codes = (owned: string[]) => groupByOwnedJar(sessions, new Set(owned)).map((s) => s.paintCode);

  test("a paint covered by a jar you own joins that jar's session", () => {
    const [black] = groupByOwnedJar(sessions, new Set(["X-18", "X-8"]));
    assert.equal(describeSession(black!).printedAs, null);
    assert.deepEqual(movedCodes(black!), ["TS-29"]);
    assert.deepEqual(black!.rows.map((r) => [r.part, r.movedFrom]), [["A7", null], ["A9", "TS-29"], ["D4", null]]);
  });

  test("the jar heads the session even when the manual never prints it", () => {
    assert.deepEqual(codes(["X-18", "X-8"]), ["X-18", "X-8"]);
  });

  test("the printed paint keeps its session when you own it, or own neither", () => {
    assert.deepEqual(codes(["X-18", "TS-29", "X-8", "LP-8"]), ["X-18", "TS-29", "LP-8"]);
    assert.deepEqual(codes([]), ["X-18", "TS-29", "LP-8"]);
  });

  test("then-brush names the jar too, and leaves uncovered paints as printed", () => {
    const [black] = groupByOwnedJar(sessions, new Set(["X-18", "X-8"]));
    assert.equal(black!.rows[1]!.thenBrush, "Edge X-8, face LP-70");
  });

  test("the stored guide isn't changed", () => {
    groupByOwnedJar(sessions, new Set(["X-18", "X-8"]));
    assert.equal(sessions[0]!.rows.length, 2);
    assert.match(sessions[1]!.rows[0]!.thenBrush!, /LP-8 Pure Yellow/);
  });

  test("the shelf is asked about paints only named in then-brush", () => {
    const toCheck = codesToCheckOnShelf(codesInSessions(sessions.slice(0, 2)));
    assert.ok(toCheck.includes("X-8") && toCheck.includes("X-18"));
  });
});

describe("splitSmallColours", () => {
  test("only detail-only colours are small; a one-part body colour is not", () => {
    const { sessions } = guide({
      sessions: [
        session("X-6 Orange", [row("Small lights", "18", "detail")]),
        session("TS-29 Semi Gloss Black", [row("Body", "20", "full")]),
      ],
    });
    const { main, small } = splitSmallColours(sessions);
    assert.deepEqual(main.map((s) => s.paintCode), ["TS-29"]);
    assert.deepEqual(small.map((s) => s.paintCode), ["X-6"]);
  });
});

describe("display", () => {
  test("another brand's callout is headed by the Tamiya bottle and says what's printed", () => {
    const { sessions } = guide({ sessions: [session("C33 Flat Black", [row("A1", "1", "full")])] });
    const heading = describeSession(sessions[0]!);
    assert.match(heading.title, /^XF-1 /);
    assert.equal(heading.printedAs, "C33 Flat Black");
  });

  test("a Tamiya callout doesn't repeat itself", () => {
    const { sessions } = guide({ sessions: [session("XF1 flat black", [row("A1", "1", "full")], "XF-1")] });
    assert.equal(describeSession(sessions[0]!).printedAs, null);
  });

  test("coverage names the area when there is one", () => {
    assert.equal(coverageLabel({ part: "B6", step: "21", coverage: "base", area: "outer face" }), "Base (outer face)");
    assert.equal(coverageLabel({ part: "B6", step: "21", coverage: "base", area: null }), "Base");
  });

  test("a closed session counts its rows by coverage, biggest first", () => {
    const { sessions } = guide({
      sessions: [session("X-7 Red", [row("A1", "1", "detail"), row("A2", "2", "full"), row("A3", "3", "full")])],
    });
    assert.equal(coverageSummary(sessions[0]!.rows), "2 full · 1 detail");
  });

  test("part numbers are picked out, paint codes aren't", () => {
    const numbers = (part: string) => splitPartNumbers(part).filter((p) => p.isNumber).map((p) => p.text);
    assert.deepEqual(numbers("Damper bodies on C10, C11"), ["C10", "C11"]);
    assert.deepEqual(numbers("Caps C21/C22"), ["C21", "C22"]);
    assert.deepEqual(numbers("Panel in X-18 on B8"), ["B8"]);
    assert.equal(splitPartNumbers("B3 (rod)").map((p) => p.text).join(""), "B3 (rod)");
  });
});

describe("guideRunState", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const started = (ago: number) => new Date(now.getTime() - ago);

  test("a run past the stall limit reads as failed, not as running forever", () => {
    assert.equal(guideRunState({ status: "running", error: null, startedAt: started(1000) }, now).state, "running");
    assert.equal(
      guideRunState({ status: "running", error: null, startedAt: started(GUIDE_STALLED_AFTER_MS + 1) }, now).state,
      "failed",
    );
  });

  test("never run, and done, are both idle", () => {
    assert.equal(guideRunState(undefined, now).state, "idle");
    assert.equal(guideRunState({ status: "done", error: null, startedAt: started(0) }, now).state, "idle");
  });
});
