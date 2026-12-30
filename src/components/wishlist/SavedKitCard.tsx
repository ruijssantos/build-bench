import Link from "next/link";

import { removeKit } from "@/app/(bench)/kits/actions";
import { ExternalLinkIcon, TrashIcon } from "@/components/icons";
import { ReadyLine } from "@/components/kits/ReadyLine";
import type { KitReadiness } from "@/db/repositories/kit-paint-requirements";
import type { KitRow } from "@/db/repositories/kits";
import ui from "@/styles/ui.module.css";

import { EditKitTrigger } from "@/components/kits/EditKitTrigger";
import { KitCardBody } from "@/components/kits/KitCardBody";
import { MarkBoughtButton } from "./MarkBoughtButton";
import styles from "@/components/kits/Kits.module.css";

/** One saved kit — box art, identity, and the things you do with it: mark it
 * bought, edit its properties, open its link, or remove it. A Server
 * Component; the only client code in it is the bought tick's pending state
 * and the Edit dialog, each its own small island.
 *
 * Like `StashKitCard`, the whole card links to the kit's page, here
 * `/wishlist/[id]`: a kit is the same object on either screen, and manuals,
 * paints and painting plan are as useful before buying it as after. Same stretched-overlay link, for the same
 * reason (no controls nested inside an `<a>`). */
export function SavedKitCard({
  kit,
  priority,
  readiness,
}: {
  kit: KitRow;
  priority?: boolean;
  readiness: KitReadiness | undefined;
}) {
  const title = kit.name ?? "kit";

  return (
    <div className={styles.card}>
      <Link href={`/wishlist/${kit.id}`} className={styles.cardStretchLink} aria-label={`Open ${title}`} />
      <KitCardBody
        imageUrl={kit.imageUrl}
        brand={kit.brand}
        name={kit.name}
        kitNumber={kit.kitNumber}
        scale={kit.scale}
        category={kit.category}
        notes={kit.notes}
        priority={priority}
        kit={kit}
        extra={<ReadyLine readiness={readiness} />}
      />
      <div className={styles.savedCardActions}>
        <MarkBoughtButton id={kit.id} />
        <div className={styles.savedSpacer} />
        <EditKitTrigger kit={kit} />
        {/* Generic now, not Scalemates-specific: a hand-entered kit can put
            any URL here — a retailer page, a forum thread, whatever's
            useful — and it renders the same link icon a resolved kit's
            Scalemates page does. */}
        {kit.scalematesUrl ? (
          <a
            className={ui.iconBtn}
            href={kit.scalematesUrl}
            target="_blank"
            rel="noopener noreferrer"
            title="Open link"
            aria-label={`Open link for ${title}`}
          >
            <ExternalLinkIcon size={16} />
          </a>
        ) : null}
        <form action={removeKit}>
          <input type="hidden" name="id" value={kit.id} />
          <button
            type="submit"
            className={`${ui.iconBtn} ${ui.iconBtnAlert}`}
            title={`Remove ${title} from the wishlist`}
            aria-label={`Remove ${title} from the wishlist`}
          >
            <TrashIcon size={16} />
          </button>
        </form>
      </div>
    </div>
  );
}
