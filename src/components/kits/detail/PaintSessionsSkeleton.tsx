import styles from "@/components/kits/Kits.module.css";
import page from "@/styles/page.module.css";
import ui from "@/styles/ui.module.css";

/** Same shape and reservation rule as `PaintsSkeleton`. */
export function PaintSessionsSkeleton() {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={styles.cardBody}>
        <span className={`${ui.moduleTitle} ${page.skeletonLine}`} style={{ width: 110 }} />
        <div className={`${styles.chip} ${page.skeletonLine}`} style={{ width: "100%", height: 60 }} />
      </div>
    </div>
  );
}
