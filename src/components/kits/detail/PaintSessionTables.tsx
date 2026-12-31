import Link from "next/link";
import type { ReactNode } from "react";

import { ChevronDownIcon } from "@/components/icons";
import styles from "@/components/kits/Kits.module.css";
import {
  coverageLabel,
  coverageSummary,
  describeSession,
  groupByOwnedJar,
  movedCodes,
  splitPartNumbers,
  splitSmallColours,
  type PaintGuide,
  type ShelfSession,
  type ShelfSessionRow,
} from "@/domain/paint-sessions";

/** A guide as tables: one per colour, then mixes, the small colours in a
 * single sitting, and what stays bare metal. All closed to begin with: a full
 * guide is several screens long, and only one colour is in the cup at a time.
 * Paints covered by a jar on the shelf are grouped under that jar. */
export function PaintSessionTables({ guide, ownedCodes }: { guide: PaintGuide; ownedCodes: ReadonlySet<string> }) {
  const { main, small } = splitSmallColours(groupByOwnedJar(guide.sessions, ownedCodes));

  return (
    <>
      {main.map((session) => (
        <SessionTable
          key={session.paintCode ?? session.label}
          heading={<SessionHeading session={session} />}
          summary={coverageSummary(session.rows)}
          note={session.note}
          paintCode={session.paintCode}
          columns={["Part", "Step", "Coverage", "Then brush"]}
          rows={session.rows.map((row) => [
            <span key="part">
              <PartText part={row.part} />
              <MovedFrom row={row} />
            </span>,
            row.step,
            coverageLabel(row),
            row.thenBrush === null ? null : <PaintText key="then" text={row.thenBrush} />,
          ])}
        />
      ))}

      {guide.mixes.length > 0 ? (
        <SessionTable
          heading="Mixes"
          summary={[...new Set(guide.mixes.map((row) => row.mix))].join(", ")}
          columns={["Mix", "Part", "Step", "Coverage"]}
          layout={styles.sessionTableMix}
          rows={guide.mixes.map((row) => [
            <PaintText key="mix" text={row.mix} />,
            <PartText key="part" part={row.part} />,
            row.step,
            coverageLabel(row),
          ])}
        />
      ) : null}

      {small.length > 0 ? (
        <SessionTable
          heading="Small colours"
          summary={small.map((session) => session.paintCode ?? session.label).join(", ")}
          note="Brush these in one sitting."
          columns={["Colour", "Part", "Step"]}
          layout={styles.sessionTableSmall}
          // One row per part rather than one per colour with the parts run
          // together, so each step stays beside the part it belongs to.
          rows={small.flatMap((session) =>
            session.rows.map((row, i) => [
              i === 0 ? <SessionHeading key="colour" session={session} /> : "",
              <span key="part">
                <PartText part={row.part} />
                {row.area ? ` (${row.area})` : null}
                <MovedFrom row={row} />
                {row.thenBrush ? (
                  <span className={styles.sessionAside}>
                    <PaintText text={row.thenBrush} />
                  </span>
                ) : null}
                {i === 0 && session.note ? <span className={styles.sessionAside}>{session.note}</span> : null}
              </span>,
              row.step,
            ]),
          )}
        />
      ) : null}

      {guide.bareMetal.length > 0 ? (
        <SessionTable
          heading="Bare metal: don’t paint"
          summary={guide.bareMetal.length === 1 ? "1 entry" : `${guide.bareMetal.length} entries`}
          columns={["Part", "Step"]}
          layout={styles.sessionTableBare}
          rows={guide.bareMetal.map((row) => [<PartText key="part" part={row.part} />, row.step])}
        />
      ) : null}
    </>
  );
}

/** One collapsible table. A native `<details>`, so it needs no client code and
 * stays open across the panel's refreshes. */
function SessionTable({
  heading,
  summary,
  note,
  paintCode,
  columns,
  rows,
  layout,
}: {
  heading: ReactNode;
  /** What's inside, readable while it's closed. */
  summary: string;
  note?: string | null;
  paintCode?: string | null;
  columns: string[];
  rows: ReactNode[][];
  layout?: string;
}) {
  return (
    <details className={styles.session}>
      <summary className={styles.sessionHead}>
        <span className={styles.sessionHeadText}>
          <h3 className={styles.sessionTitle}>{heading}</h3>
          <span className={styles.sessionSummary}>{summary}</span>
        </span>
        <ChevronDownIcon size={16} className={styles.sessionChevron} aria-hidden="true" />
      </summary>
      <div className={styles.sessionBody}>
        {note ? <p className={styles.sessionNote}>{note}</p> : null}
        <table className={`${styles.sessionTable} ${layout ?? ""}`}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((cells, i) => (
              <tr key={i}>
                {cells.map((cell, j) => (
                  <td key={columns[j]}>{cell ?? "—"}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {paintCode ? (
          <Link className={styles.sessionBenchLink} href={`/thinner?code=${encodeURIComponent(paintCode)}`}>
            Thin {paintCode} on the Thinner bench
          </Link>
        ) : null}
      </div>
    </details>
  );
}

/** The bottle to load. Not a link — it sits in the row you tap to open. */
function SessionHeading({ session }: { session: ShelfSession }) {
  const { title, hex, printedAs } = describeSession(session);
  const moved = movedCodes(session);
  const every = session.rows.every((row) => row.movedFrom);
  // Codes alone when parts moved in: each row says which of them it was.
  const aside = moved.length > 0 ? `${every ? "for" : "also for"} ${moved.join(", ")}` : printedAs && `printed as ${printedAs}`;
  return (
    <span className={styles.sessionPaint}>
      <span className={styles.paintDot} style={{ background: hex }} aria-hidden="true" />
      <span>
        {title}
        {aside ? <span className={styles.sessionPrintedAs}> {aside}</span> : null}
      </span>
    </span>
  );
}

/** What the manual calls for on this part, when that isn't the jar in hand. */
function MovedFrom({ row }: { row: ShelfSessionRow }) {
  return row.movedFrom ? (
    <span className={styles.sessionAside}>
      <PaintText text={`${row.movedFrom} in the manual`} />
    </span>
  ) : null;
}

/** Keeps "X-18" on one line — in a phone's narrow columns the browser would
 * otherwise break it at the hyphen. */
function PaintText({ text }: { text: string }) {
  return text.split(/([A-Z]{1,2}-\d+)/).map((piece, i) =>
    i % 2 === 1 ? (
      <span key={i} className={styles.sessionCode}>
        {piece}
      </span>
    ) : (
      piece
    ),
  );
}

function PartText({ part }: { part: string }) {
  return splitPartNumbers(part).map((piece, i) =>
    piece.isNumber ? <strong key={i}>{piece.text}</strong> : <span key={i}>{piece.text}</span>,
  );
}
