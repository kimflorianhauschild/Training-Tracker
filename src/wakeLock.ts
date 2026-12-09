import { useEffect, useState } from "react";

const KEY = "trainingTracker.keepAwake.v1";

type Sentinel = { release: () => Promise<void>; addEventListener: (t: string, f: () => void) => void };

export const wakeLockSupported =
  typeof navigator !== "undefined" && "wakeLock" in navigator;

/**
 * Bildschirm anlassen, solange `active` gilt und Kim es eingeschaltet hat.
 * Die Einstellung wird gemerkt. Android gibt die Sperre beim Wechsel in
 * eine andere App frei; beim Zurückkommen wird sie neu angefordert.
 */
export function useKeepAwake(active: boolean) {
  const [enabled, setEnabled] = useState(() => localStorage.getItem(KEY) === "1");
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    localStorage.setItem(KEY, enabled ? "1" : "0");
  }, [enabled]);

  useEffect(() => {
    if (!active || !enabled || !wakeLockSupported) return;
    let sentinel: Sentinel | null = null;
    let cancelled = false;

    async function request() {
      if (document.visibilityState !== "visible" || sentinel) return;
      try {
        const s = (await (navigator as unknown as {
          wakeLock: { request: (t: "screen") => Promise<Sentinel> };
        }).wakeLock.request("screen")) as Sentinel;
        if (cancelled) {
          void s.release();
          return;
        }
        sentinel = s;
        setLocked(true);
        s.addEventListener("release", () => {
          sentinel = null;
          setLocked(false);
        });
      } catch {
        setLocked(false);
      }
    }

    void request();
    document.addEventListener("visibilitychange", request);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", request);
      void sentinel?.release();
      sentinel = null;
      setLocked(false);
    };
  }, [active, enabled]);

  return { enabled, locked, toggle: () => setEnabled((v) => !v) };
}
