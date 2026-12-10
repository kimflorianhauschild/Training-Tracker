import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBackHandler } from "./back";

/** Ein Schritt der Tour. Ohne `target` (oder wenn es nicht da ist) erscheint die Karte mittig. */
export interface TourStep {
  /** CSS-Selektor des Elements, das hervorgehoben wird. Mehrere: das erste vorhandene. */
  target?: string | string[];
  title: string;
  text: React.ReactNode;
  /** Schritt auslassen, wenn sein Ziel fehlt (statt die Karte mittig zu zeigen). */
  skipIfMissing?: boolean;
}

const PAD = 6; // Abstand des Lichtkegels um das Element
const GAP = 12; // Abstand zwischen Lichtkegel und Karte
const MARGIN = 12; // Abstand zum Bildschirmrand

function findTarget(step: TourStep): HTMLElement | null {
  const selectors = step.target == null ? [] : Array.isArray(step.target) ? step.target : [step.target];
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el && el.getClientRects().length > 0) return el;
  }
  return null;
}

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Geführte Tour: dunkelt die App ab, hebt Schritt für Schritt ein Element hervor
 * und erklärt es in einer Karte. „Überspringen“, „Fertig“ und die Zurück-Geste
 * beenden die Tour (sie gilt dann als gesehen).
 */
export default function Tour({ steps, onDone }: { steps: TourStep[]; onDone: () => void }) {
  useBackHandler(true, onDone);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [cardHeight, setCardHeight] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLElement | null>(null);

  // Schritte, deren Ziel fehlt, beim Öffnen überspringen.
  const [visible] = useState(() => steps.filter((s) => !s.skipIfMissing || findTarget(s)));
  const step = visible[Math.min(index, visible.length - 1)];
  const last = index >= visible.length - 1;

  // Ziel suchen, in die Mitte scrollen und seine Lage laufend nachführen
  // (Scrollen, Drehen, nachladende Listen).
  useLayoutEffect(() => {
    if (!step) return;
    const el = findTarget(step);
    targetRef.current = el;
    if (el) {
      const r = el.getBoundingClientRect();
      const fits = r.top >= 70 && r.bottom <= window.innerHeight - 200;
      if (!fits) el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    let frame = 0;
    let prev = "";
    const tick = () => {
      const t = targetRef.current;
      if (t && !t.isConnected) targetRef.current = findTarget(step);
      const cur = targetRef.current;
      if (cur) {
        const r = cur.getBoundingClientRect();
        const next = { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
        const k = `${Math.round(next.top)}|${Math.round(next.left)}|${Math.round(next.width)}|${Math.round(next.height)}`;
        if (k !== prev) {
          prev = k;
          setBox(next);
        }
      } else if (prev !== "none") {
        prev = "none";
        setBox(null);
      }
      if (cardRef.current) setCardHeight(cardRef.current.offsetHeight);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    cardRef.current?.focus();
  }, [index]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onDone();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!step) return null;

  function next() {
    if (last) onDone();
    else setIndex((i) => i + 1);
  }

  // Karte unter das Element, wenn dort Platz ist, sonst darüber.
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  let cardStyle: React.CSSProperties;
  if (box) {
    const below = box.top + box.height + GAP;
    const spaceBelow = vh - below - MARGIN;
    const spaceAbove = box.top - GAP - MARGIN;
    if (spaceBelow >= cardHeight || spaceBelow >= spaceAbove) {
      cardStyle = { top: Math.min(below, vh - MARGIN - cardHeight) };
    } else {
      cardStyle = { top: Math.max(MARGIN, box.top - GAP - cardHeight) };
    }
  } else {
    cardStyle = { top: Math.max(MARGIN, (vh - cardHeight) / 2) };
  }

  return (
    <div className="tour" role="presentation">
      {/* Fängt Antippen ab, damit während der Tour nichts aus Versehen ausgelöst wird. */}
      <div className="tour-blocker" onClick={(e) => e.stopPropagation()} />
      <div
        className={"tour-spot" + (box ? "" : " none")}
        style={box ? { top: box.top, left: box.left, width: box.width, height: box.height } : undefined}
        aria-hidden="true"
      />
      <div
        ref={cardRef}
        className="tour-card card"
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        tabIndex={-1}
      >
        <div className="tour-progress" aria-label={`Schritt ${index + 1} von ${visible.length}`}>
          {visible.map((_, i) => (
            <span key={i} className={"tour-dot" + (i === index ? " on" : i < index ? " done" : "")} />
          ))}
        </div>
        <h2 id="tour-title" className="tour-title">
          {step.title}
        </h2>
        <div id="tour-text" className="tour-text">
          {step.text}
        </div>
        <div className="tour-actions">
          {!last ? (
            <button type="button" className="ghost tour-skip" onClick={onDone}>
              Überspringen
            </button>
          ) : (
            <span />
          )}
          <div className="tour-nav">
            {index > 0 && (
              <button type="button" className="ghost" onClick={() => setIndex((i) => i - 1)}>
                Zurück
              </button>
            )}
            <button type="button" className="primary" onClick={next}>
              {last ? "Los geht's" : "Weiter"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
