"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { startPaintSessions } from "@/app/(bench)/kits/actions";
import { PaintsIcon } from "@/components/icons";
import page from "@/styles/page.module.css";
import ui from "@/styles/ui.module.css";

/**
 * The Paint sessions panel's client half: a button that starts a run and a
 * refresher that watches one. Neither holds the run's state — its row does —
 * so leaving the page and coming back shows the same thing.
 */
export function BuildSessionsButton({ manualId, kitId, label }: { manualId: number; kitId: number; label: string }) {
  const router = useRouter();
  const [starting, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    start(async () => {
      try {
        const result = await startPaintSessions(manualId, kitId, true);
        if (!result.ok) {
          setError(result.error);
          return;
        }
        // The panel's read is uncached, so there's no tag to expire — just
        // re-render to show the run.
        router.refresh();
      } catch {
        setError("Couldn't start the paint sessions — try again.");
      }
    });
  }

  return (
    <>
      <button type="button" className={`${ui.btn} ${ui.btnSm}`} onClick={run} disabled={starting}>
        <PaintsIcon size={14} /> {starting ? "Starting…" : label}
      </button>
      {error ? (
        <span className={`${page.status} ${page.statusError}`} role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

/** A run takes minutes; every 15s is prompt enough and costs one row read. */
const POLL_MS = 15_000;

/** Re-renders the page while a run is going, so the guide replaces the
 * spinner without a reload. Unmounts — and stops — with the spinner. */
export function RefreshWhileRunning() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
