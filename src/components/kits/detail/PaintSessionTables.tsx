import Link from "next/link";
import type { ReactNode } from "react";

import styles from "@/components/kits/Kits.module.css";
import {
  coverageLabel,
  describeSession,
  splitPartNumbers,
  splitSmallColours,
  type PaintGuide,
  type PaintSession,
} from "@/domain/paint-sessions";

/** A guide as tables: one per colour, then mixes, the small colours in a
 * single sitting, and what stays bare metal. */
export function PaintSessionTables({ guide }: { guide: PaintGuide }) {
  const { main, small } = splitSmallColours(guide.sessions);

  return (
    <>
      {main.map((session) => (
        <SessionTable
          key={session.paintCode ?? session.label}
          heading={<SessionHeading session={session} />}
          note={session.note}
          columns={["Part", "Step", "Coverage", "Then brush"]}
          rows={session.rows.map((row) => [
            <PartText key="part" part={row.part} />,
            row.step,
            coverageLabel(row),
            row.thenBrush === null ? null : <PaintText key="then" text={row.thenBrush} />,
          ])}
        />
      ))}

      {guide.mixes.length > 0 ? (
        <SessionTable
          heading="Mixes"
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
          columns={["Part", "Step"]}
          layout={styles.sessionTableBare}
          rows={guide.bareMetal.map((row) => [<PartText key="part" part={row.part} />, row.step])}
        />
      ) : null}
    </>
  );
}

function SessionTable({
  heading,
  note,
  columns,
  rows,
  layout,
}: {
  heading: ReactNode;
  note?: string | null;
  columns: string[];
  rows: ReactNode[][];
  layout?: string;
}) {
  return (
    <div className={styles.session}>
      <h3 className={styles.sessionTitle}>{heading}</h3>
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
    </div>
  );
}

/** The bottle to load, linking to its ratio on the Thinner bench as every
 * other paint on this page does. */
function SessionHeading({ session }: { session: PaintSession }) {
  const { title, hex, printedAs } = describeSession(session);
  const body = (
    <>
      <span className={styles.paintDot} style={{ background: hex }} aria-hidden="true" />
      <span>
        {title}
        {printedAs ? <span className={styles.sessionPrintedAs}> printed as {printedAs}</span> : null}
      </span>
    </>
  );
  return session.paintCode ? (
    <Link
      className={styles.sessionPaint}
      href={`/thinner?code=${encodeURIComponent(session.paintCode)}`}
      title="Open on the Thinner bench"
    >
      {body}
    </Link>
  ) : (
    <span className={styles.sessionPaint}>{body}</span>
  );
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
