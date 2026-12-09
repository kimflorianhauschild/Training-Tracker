import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Pausentimer: startet nach jedem gespeicherten Satz. Er rechnet mit einer
 * Endzeit, läuft also auch weiter, wenn die App kurz im Hintergrund war.
 * Die zuletzt eingestellte Pausenlänge wird gemerkt.
 */

const DURATION_KEY = "trainingTracker.restSeconds.v1";
const ENABLED_KEY = "trainingTracker.restTimer.v1";
const DEFAULT_SECONDS = 120;

type TimerState = {
  endAt: number;
  total: number;
  label: string;
  done: boolean;
} | null;

let state: TimerState = null;
const listeners = new Set<() => void>();
function emit(next: TimerState) {
  state = next;
  listeners.forEach((l) => l());
}

export function restSeconds(): number {
  const n = Number(localStorage.getItem(DURATION_KEY));
  return Number.isFinite(n) && n >= 15 ? n : DEFAULT_SECONDS;
}

export function restTimerEnabled(): boolean {
  // Standardmäßig aus; erst nach Einschalten im Konto-Fenster aktiv.
  return localStorage.getItem(ENABLED_KEY) === "1";
}

export function setRestTimerEnabled(on: boolean) {
  localStorage.setItem(ENABLED_KEY, on ? "1" : "0");
  if (!on) emit(null);
}

export function startRestTimer(label: string) {
  if (!restTimerEnabled()) return;
  const total = restSeconds();
  emit({ endAt: Date.now() + total * 1000, total, label, done: false });
}

function adjust(delta: number) {
  if (!state) return;
  const remaining = Math.max(0, Math.round((state.endAt - Date.now()) / 1000));
  const nextRemaining = Math.max(0, remaining + delta);
  const total = Math.max(15, state.total + delta);
  localStorage.setItem(DURATION_KEY, String(total));
  emit({ ...state, total, endAt: Date.now() + nextRemaining * 1000, done: nextRemaining === 0 });
}

export function stopRestTimer() {
  emit(null);
}

function useTimer(): TimerState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state
  );
}

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function RestTimer() {
  const timer = useTimer();
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!timer) return;
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [timer]);

  const remaining = timer ? Math.max(0, Math.ceil((timer.endAt - now) / 1000)) : 0;

  // Am Ende einmal vibrieren und den Timer kurz als „Weiter!“ stehen lassen.
  useEffect(() => {
    if (!timer || timer.done || remaining > 0) return;
    try {
      navigator.vibrate?.([300, 150, 300]);
    } catch {
      // Vibration nicht verfügbar
    }
    emit({ ...timer, done: true });
  }, [timer, remaining]);

  useEffect(() => {
    if (!timer?.done) return;
    const id = window.setTimeout(() => emit(null), 8000);
    return () => window.clearTimeout(id);
  }, [timer?.done]);

  if (!timer) return null;
  const progress = timer.total > 0 ? 1 - remaining / timer.total : 1;
  const deg = Math.round(Math.min(1, Math.max(0, progress)) * 360);

  return (
    <div className={"rest-timer" + (timer.done ? " done" : "")} role="timer" aria-live="off">
      <div className="rest-top">
        <div
          className="rest-ring"
          aria-hidden="true"
          style={{
            background: `conic-gradient(var(--accent) ${deg}deg, rgba(56, 189, 248, 0.18) 0)`
          }}
        >
          <span />
        </div>
        <div className="rest-text">
          <span className="rest-label">{timer.done ? "Pause vorbei" : timer.label}</span>
          <span className="rest-time">{timer.done ? "Weiter!" : fmt(remaining)}</span>
        </div>
        <span className="rest-total">
          von {fmt(timer.total)}
          <br />
          vibriert am Ende
        </span>
      </div>
      <div className="rest-actions">
        <button type="button" onClick={() => adjust(-15)} disabled={timer.done}>
          −15 s
        </button>
        <button type="button" onClick={() => adjust(15)}>
          +15 s
        </button>
        <button type="button" className="rest-done" onClick={stopRestTimer}>
          {timer.done ? "Schließen" : "Fertig"}
        </button>
      </div>
    </div>
  );
}
