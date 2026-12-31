import { connection } from "next/server";

import styles from "@/components/kits/Kits.module.css";
import { listKitManuals, type KitManualRow } from "@/db/repositories/kit-manuals";
import { listKitPaintGuides, type PaintGuideRow } from "@/db/repositories/kit-paint-guides";
import { listShelfPaintCodes } from "@/db/repositories/inventory";
import { formatTimestampDate } from "@/domain/dates";
import { codesToCheckOnShelf } from "@/domain/kit-paints";
import { codesInSessions, formatGuideCost, guideRunState, isEmptyGuide } from "@/domain/paint-sessions";
import page from "@/styles/page.module.css";
import ui from "@/styles/ui.module.css";

import { BuildSessionsButton, RefreshWhileRunning } from "./PaintSessionsControls";
import { PaintSessionTables } from "./PaintSessionTables";

/**
 * Paint sessions — docs/PLAN.md §5.5. Each manual's parts grouped by the paint
 * they take, so a colour can be loaded once and used on everything that
 * needs it.
 *
 * Started by extracting a manual's paint list, or by the button here for a
 * manual extracted before this existed. A previous guide stays on screen
 * while a rebuild runs or after one fails.
 */
export async function PaintSessionsPanel({ kitId }: { kitId: number }) {
  await connection();
  const [manuals, guides] = await Promise.all([listKitManuals(kitId), listKitPaintGuides(kitId)]);
  const codes = codesInSessions(guides.flatMap((row) => row.guide?.sessions ?? []));
  const shelf = await listShelfPaintCodes(codesToCheckOnShelf(codes));
  const now = new Date();

  return (
    <div className={styles.card}>
      <div className={styles.cardBody}>
        <span className={ui.moduleTitle}>Paint sessions</span>
        {manuals.length === 0 ? (
          <div className={page.emptyCard}>
            Upload a manual and extract its paint list to get its parts grouped by paint — one session per colour.
          </div>
        ) : (
          manuals.map((manual) => (
            <ManualSessions
              key={manual.id}
              manual={manual}
              row={guides.find((guide) => guide.manualId === manual.id)}
              showName={manuals.length > 1}
              ownedCodes={shelf.owned}
              now={now}
            />
          ))
        )}
      </div>
    </div>
  );
}

function ManualSessions({
  manual,
  row,
  showName,
  ownedCodes,
  now,
}: {
  manual: KitManualRow;
  row: PaintGuideRow | undefined;
  showName: boolean;
  ownedCodes: ReadonlySet<string>;
  now: Date;
}) {
  const run = guideRunState(row, now);
  const guide = row?.guide;

  return (
    <section className={styles.sessionManual}>
      {showName ? <div className={styles.manualName}>{manual.filename ?? "manual.pdf"}</div> : null}

      {guide ? (
        isEmptyGuide(guide) ? (
          <div className={page.emptyCard}>No painting steps found in this manual.</div>
        ) : (
          <>
            <p className={styles.sessionNote}>
              One session per colour. <strong>Base</strong>: spray the whole part, then brush its other colours.{" "}
              <strong>Detail</strong>: brush or mask a small area only.
            </p>
            <PaintSessionTables guide={guide} ownedCodes={ownedCodes} />
          </>
        )
      ) : run.state === "idle" ? (
        <div className={page.emptyCard}>
          Group this manual&rsquo;s parts by paint — one session per colour. Reads every page, so it takes a few minutes.
        </div>
      ) : null}

      <div className={`${styles.manualActions} ${styles.sessionActions}`}>
        {run.state === "running" ? (
          <span className={page.status} role="status">
            <span className={page.spinner} />
            Reading every step of the manual — this takes a few minutes, and you can leave the page.
            <RefreshWhileRunning />
          </span>
        ) : (
          <>
            <BuildSessionsButton
              manualId={manual.id}
              kitId={manual.kitId}
              label={run.state === "failed" ? "Try again" : guide ? "Rebuild" : "Create paint sessions"}
            />
            {run.state === "failed" ? (
              <span className={`${page.status} ${page.statusError}`} role="alert">
                {run.error}
              </span>
            ) : row?.guide && row.usage ? (
              <span className={styles.manualMeta}>
                Read by Claude on {formatTimestampDate(row.builtAt) ?? "an earlier run"} for about{" "}
                {formatGuideCost(row.usage)} — check against the manual before you spray.
              </span>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
