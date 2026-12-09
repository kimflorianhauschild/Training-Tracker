import { useEffect, useRef } from "react";

/**
 * Native Zurück-Geste/-Taste (Android, iOS-Wischgeste, Browser-Zurück):
 * Jede offene „Ebene“ (Unterseite, Dialog, Kalender …) legt einen eigenen
 * History-Eintrag an. Zurück schließt dann genau die oberste Ebene, statt
 * die App zu verlassen. Erst wenn keine Ebene mehr offen ist, geht Zurück
 * wirklich aus der App heraus.
 */

interface Layer {
  onBack: () => void;
}

const stack: Layer[] = [];
/** Eigene history.back()-Aufrufe, deren popstate wir übergehen. */
let ignorePops = 0;
/** pushState erst ausführen, wenn alle eigenen back()-Aufrufe angekommen sind. */
let pendingPushes = 0;

const MARK = "trainingTrackerLayer";

function push() {
  if (ignorePops > 0) pendingPushes++;
  else history.pushState({ [MARK]: stack.length }, "");
}

function flushPushes() {
  while (pendingPushes > 0 && ignorePops === 0) {
    pendingPushes--;
    history.pushState({ [MARK]: stack.length - pendingPushes }, "");
  }
}

/** Mehrere Rückschritte im selben Moment (z. B. Dialog und Unterseite) gebündelt ausführen. */
let backSteps = 0;
function goBack() {
  if (backSteps++ > 0) return;
  ignorePops++; // history.go(-n) löst genau ein popstate aus
  queueMicrotask(() => {
    const n = backSteps;
    backSteps = 0;
    history.go(-n);
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", (e) => {
    if (ignorePops > 0) {
      ignorePops--;
      flushPushes();
      return;
    }
    const top = stack.pop();
    top?.onBack();
    // Übrig gebliebene Einträge (z. B. nach Neuladen der Seite) überspringen
    const depth = (e.state && typeof e.state[MARK] === "number" ? e.state[MARK] : 0) as number;
    if (depth > stack.length) goBack();
  });
}

function register(onBack: () => void): () => void {
  const layer: Layer = { onBack };
  stack.push(layer);
  push();
  return () => {
    const i = stack.indexOf(layer);
    if (i < 0) return; // schon per Zurück geschlossen
    stack.splice(i, 1);
    if (pendingPushes > 0) pendingPushes--; // Eintrag wurde noch gar nicht angelegt
    else goBack(); // per Knopf geschlossen: eigenen History-Eintrag wieder entfernen
  };
}

/** Solange `active` gilt, schließt die Zurück-Geste diese Ebene über `onBack`. */
export function useBackHandler(active: boolean, onBack: () => void) {
  const ref = useRef(onBack);
  ref.current = onBack;
  useEffect(() => {
    if (!active) return;
    return register(() => ref.current());
  }, [active]);
}
