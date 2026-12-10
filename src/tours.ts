/**
 * Einführungs-Touren (Tutorial): Welche Tour schon angesehen wurde, wird pro Konto
 * auf dem Server gespeichert (/api/prefs), damit sie auch auf einem neuen Handy
 * nicht noch einmal erscheint. Lokal gibt es eine Kopie, damit die App offline
 * weiß, was schon gezeigt wurde. Offline gemerkte Änderungen werden nachgereicht.
 */
import { useEffect, useSyncExternalStore } from "react";

export type TourId = "start" | "area" | "exercise";
export const ALL_TOURS: TourId[] = ["start", "area", "exercise"];

interface Stored {
  seen: TourId[];
  /** Lokale Änderung ist noch nicht beim Server. */
  dirty: boolean;
}

export interface ToursState {
  /** Erst true, wenn klar ist, was schon gesehen wurde (Server gefragt oder offline). */
  ready: boolean;
  seen: ReadonlySet<TourId>;
}

const key = (playerId: number) => `trainingTracker.tours.v1.${playerId}`;

let playerId: number | null = null;
let stored: Stored = { seen: [], dirty: false };
let state: ToursState = { ready: false, seen: new Set() };
const listeners = new Set<() => void>();

function emit(ready = state.ready) {
  state = { ready, seen: new Set(stored.seen) };
  listeners.forEach((l) => l());
}

function readLocal(id: number): Stored | null {
  try {
    const raw = localStorage.getItem(key(id));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored>;
    return {
      seen: Array.isArray(v.seen) ? v.seen.filter((t): t is TourId => ALL_TOURS.includes(t)) : [],
      dirty: !!v.dirty
    };
  } catch {
    return null;
  }
}

function writeLocal() {
  if (playerId == null) return;
  try {
    localStorage.setItem(key(playerId), JSON.stringify(stored));
  } catch {
    // Speicher gesperrt: dann eben nur für diese Sitzung
  }
}

async function push(): Promise<void> {
  if (playerId == null) return;
  const id = playerId;
  const res = await fetch("/api/prefs", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tours: stored.seen })
  });
  if (!res.ok) throw new Error(`Fehler ${res.status}`);
  if (playerId === id) {
    stored = { ...stored, dirty: false };
    writeLocal();
  }
}

/** Offline gemerkte Änderung hochladen (z. B. sobald wieder Netz da ist). */
function flush() {
  if (stored.dirty && navigator.onLine) push().catch(() => {});
}

if (typeof window !== "undefined") window.addEventListener("online", flush);

/** Stand für dieses Konto laden: lokal sofort, danach vom Server. */
function load(id: number) {
  playerId = id;
  const local = readLocal(id);
  stored = local ?? { seen: [], dirty: false };
  emit(false);

  if (stored.dirty) {
    // Lokale Änderung ist neuer als der Server: hochladen, nicht überschreiben.
    emit(true);
    flush();
    return;
  }
  if (!navigator.onLine) {
    emit(true);
    return;
  }
  fetch("/api/prefs", { credentials: "same-origin" })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Fehler ${res.status}`);
      const data = (await res.json()) as { tours?: unknown };
      if (playerId !== id || stored.dirty) return;
      const tours = Array.isArray(data.tours) ? data.tours : [];
      stored = { seen: ALL_TOURS.filter((t) => tours.includes(t)), dirty: false };
      writeLocal();
    })
    .catch(() => {
      // Server nicht erreichbar: mit dem lokalen Stand weitermachen
    })
    .finally(() => {
      if (playerId === id) emit(true);
    });
}

function save(seen: TourId[]) {
  stored = { seen, dirty: true };
  writeLocal();
  emit(true);
  if (navigator.onLine) push().catch(() => {});
}

/** Tour als gesehen merken (auch wenn sie übersprungen wurde). */
export function markTourSeen(tour: TourId) {
  if (stored.seen.includes(tour)) return;
  save([...stored.seen, tour]);
}

/** „Tutorial erneut ansehen“: alle Touren wieder zeigen. */
export function resetTours() {
  save([]);
}

export function useTours(id: number | null): ToursState {
  useEffect(() => {
    if (id != null && id !== playerId) load(id);
  }, [id]);
  const current = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state
  );
  // Bis der Stand dieses Kontos geladen ist: noch nichts zeigen.
  return id != null && id === playerId ? current : NOT_READY;
}

const NOT_READY: ToursState = { ready: false, seen: new Set() };

