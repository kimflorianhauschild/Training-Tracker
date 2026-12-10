/**
 * Abgleich mit der Worker-API (Cloudflare D1).
 *
 * Alle Einträge werden zuerst lokal gespeichert (IndexedDB) und landen
 * zusätzlich im Ausgang. Der Ausgang wird hochgeladen, sobald Netz da ist;
 * im selben Schritt kommen Änderungen von anderen Geräten zurück.
 */
import { useSyncExternalStore } from "react";
import {
  db,
  FROM_SERVER,
  onOutboxWrite,
  SYNCED_TABLES,
  type OutboxEntry,
  type SyncedTable
} from "./db";

export interface Player {
  id: number;
  name: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Fehler ${res.status}`);
  return data;
}

// ---------- Angemeldete Person (lokal gemerkt, damit die App offline startet) ----------

const PLAYER_KEY = "trainingTracker.player.v1";
const CURSOR_KEY = "trainingTracker.syncCursor.v1";

function readPlayer(): Player | null {
  try {
    const raw = localStorage.getItem(PLAYER_KEY);
    return raw ? (JSON.parse(raw) as Player) : null;
  } catch {
    return null;
  }
}

let player: Player | null = readPlayer();

function setPlayer(next: Player | null) {
  player = next;
  if (next) localStorage.setItem(PLAYER_KEY, JSON.stringify(next));
  else localStorage.removeItem(PLAYER_KEY);
  emit();
}

const getCursor = () => Number(localStorage.getItem(CURSOR_KEY) ?? 0) || 0;
const setCursor = (c: number) => localStorage.setItem(CURSOR_KEY, String(c));

// ---------- Status für die Anzeige ----------

export interface SyncStatus {
  player: Player | null;
  /** Server lehnt die Sitzung ab: neu anmelden, die lokalen Daten bleiben erhalten. */
  needsLogin: boolean;
  syncing: boolean;
  offline: boolean;
  error: string | null;
  lastSync: number | null;
  /** Gerade erzeugter Wiederherstellungscode, der einmal angezeigt werden muss. */
  recoveryCode: string | null;
}

let status: SyncStatus = {
  player,
  needsLogin: false,
  syncing: false,
  offline: typeof navigator !== "undefined" && !navigator.onLine,
  error: null,
  lastSync: null,
  recoveryCode: null
};
const listeners = new Set<() => void>();

function emit(patch: Partial<SyncStatus> = {}) {
  status = { ...status, ...patch, player };
  listeners.forEach((l) => l());
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status
  );
}

// ---------- Abgleich ----------

const BATCH = 100; // muss zu MAX_CHANGES im Worker passen

interface SyncResponse {
  cursor: number;
  more: boolean;
  changes: OutboxEntry[];
}

let running: Promise<void> | null = null;
let again = false;

/** Startet einen Abgleich. Läuft schon einer, wird danach direkt noch einer gemacht. */
export function syncNow(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncOnce() {
  if (!player || status.needsLogin) return;
  if (!navigator.onLine) {
    emit({ offline: true });
    return;
  }
  emit({ syncing: true, offline: false });
  try {
    for (let round = 0; round < 1000; round++) {
      const outgoing = await db.outbox.orderBy("seq").limit(BATCH).toArray();
      const res = await call<SyncResponse>("sync", {
        since: getCursor(),
        changes: outgoing.map(({ table, id, op, row }) => ({ table, id, op, row }))
      });
      await applyResponse(outgoing, res);
      const pending = await db.outbox.count();
      if (pending === 0 && !res.more) break;
    }
    emit({ syncing: false, error: null, lastSync: Date.now() });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      emit({ syncing: false, needsLogin: true, error: null });
    } else if (e instanceof TypeError || !navigator.onLine) {
      emit({ syncing: false, offline: true });
    } else {
      emit({ syncing: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
}

async function applyResponse(sent: OutboxEntry[], res: SyncResponse) {
  await db.transaction("rw", [...SYNCED_TABLES, "outbox"], async (tx) => {
    (tx.idbtrans as unknown as Record<symbol, unknown>)[FROM_SERVER] = true;
    await db.outbox.bulkDelete(sent.map((e) => e.seq!));
    // Was inzwischen lokal erneut geändert wurde, nicht mit dem Serverstand überschreiben.
    const stillPending = new Set((await db.outbox.toArray()).map((e) => `${e.table}/${e.id}`));
    for (const c of res.changes) {
      if (stillPending.has(`${c.table}/${c.id}`)) continue;
      const table = db.table(c.table as SyncedTable);
      if (c.op === "delete") await table.delete(c.id);
      else if (c.row) await table.put(c.row);
    }
  });
  setCursor(res.cursor);
}

// ---------- Anmelden / Abmelden ----------

async function afterLogin(p: Player) {
  if (player && player.id !== p.id) {
    // Anderes Konto: lokale Daten des vorigen Kontos nicht vermischen.
    await clearLocal();
  }
  setPlayer(p);
  emit({ needsLogin: false, error: null });
  void syncNow();
}

export async function login(name: string, password: string) {
  const { player: p } = await call<{ player: Player }>("login", { name, pin: password });
  await afterLogin(p);
}

export async function register(setupCode: string, name: string, password: string) {
  const { player: p, recoveryCode } = await call<{ player: Player; recoveryCode?: string | null }>(
    "register",
    { setupCode, name, pin: password }
  );
  await afterLogin(p);
  if (recoveryCode) emit({ recoveryCode });
}

// ---------- Passwort vergessen / ändern, Konten verwalten ----------

/** Mit Wiederherstellungscode ein neues Passwort setzen und dabei anmelden. */
export async function resetPassword(name: string, code: string, password: string) {
  const { player: p, recoveryCode } = await call<{ player: Player; recoveryCode: string }>(
    "reset-password",
    { name, code, pin: password }
  );
  await afterLogin(p);
  emit({ recoveryCode });
}

/** Neuen Wiederherstellungscode erzeugen und anzeigen (der alte gilt dann nicht mehr). */
export async function newRecoveryCode() {
  const { recoveryCode } = await call<{ recoveryCode: string }>("recovery-code", {});
  emit({ recoveryCode });
}

export function dismissRecoveryCode() {
  emit({ recoveryCode: null });
}

export interface AccountInfo {
  admin: boolean;
  hasRecoveryCode: boolean;
}

export const fetchAccountInfo = () => call<AccountInfo>("account");

export async function changePassword(current: string, password: string) {
  await call("password", { current, pin: password });
}

export interface ManagedPlayer {
  id: number;
  name: string;
  createdAt: string;
  hasRecoveryCode: boolean;
  me: boolean;
}

export async function listPlayers(): Promise<ManagedPlayer[]> {
  return (await call<{ players: ManagedPlayer[] }>("admin/players")).players;
}

export async function adminSetPassword(playerId: number, password: string) {
  await call("admin/reset", { playerId, pin: password });
}

/** Zahl der Einträge, die noch nicht hochgeladen sind. */
export const pendingCount = () => db.outbox.count();

export async function logout() {
  try {
    await call("logout", {});
  } catch {
    // offline: Sitzung läuft dann einfach ab
  }
  await clearLocal();
  setPlayer(null);
  emit({ needsLogin: false, error: null, lastSync: null });
}

async function clearLocal() {
  await db.transaction("rw", [...SYNCED_TABLES, "outbox"], async (tx) => {
    (tx.idbtrans as unknown as Record<symbol, unknown>)[FROM_SERVER] = true;
    for (const t of SYNCED_TABLES) await db.table(t).clear();
    await db.outbox.clear();
  });
  localStorage.removeItem(CURSOR_KEY);
}

// ---------- Import der Sicherung aus der alten App ----------

export interface ImportResult {
  counts: Record<SyncedTable, number>;
}

/**
 * Liest eine Sicherungsdatei (sicherung.html der alten App) ein. IDs bleiben
 * erhalten, deshalb ist ein erneuter Import harmlos: Er überschreibt nur.
 */
export async function importBackup(file: File): Promise<ImportResult> {
  const parsed = JSON.parse(await file.text()) as { tables?: Record<string, unknown> };
  if (!parsed.tables || typeof parsed.tables !== "object") {
    throw new Error("Das ist keine Sicherungsdatei des Training Trackers.");
  }
  const counts = Object.fromEntries(SYNCED_TABLES.map((t) => [t, 0])) as Record<SyncedTable, number>;
  const rowsByTable = new Map<SyncedTable, Record<string, unknown>[]>();
  for (const t of SYNCED_TABLES) {
    const raw = parsed.tables[t];
    if (raw === undefined) continue;
    if (!Array.isArray(raw)) throw new Error(`Tabelle ${t} ist beschädigt.`);
    const rows = raw.map((r) => {
      if (!r || typeof r !== "object" || typeof (r as { id?: unknown }).id !== "string") {
        throw new Error(`Ein Eintrag in ${t} hat keine gültige ID.`);
      }
      // Felder von Dexie Cloud (owner, realmId, $…) werden nicht mehr gebraucht.
      const { owner: _o, realmId: _r, ...rest } = r as Record<string, unknown>;
      return Object.fromEntries(Object.entries(rest).filter(([k]) => !k.startsWith("$")));
    });
    rowsByTable.set(t, rows);
    counts[t] = rows.length;
  }
  if (rowsByTable.size === 0) throw new Error("In der Datei wurden keine Trainingsdaten gefunden.");
  await db.transaction("rw", [...SYNCED_TABLES], async () => {
    for (const [t, rows] of rowsByTable) await db.table(t).bulkPut(rows);
  });
  void syncNow();
  return { counts };
}

// ---------- Automatisch abgleichen ----------

let started = false;

export function startAutoSync() {
  if (started) return;
  started = true;
  window.addEventListener("online", () => {
    emit({ offline: false });
    void syncNow();
  });
  window.addEventListener("offline", () => emit({ offline: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void syncNow();
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible") void syncNow();
  }, 60_000);

  // Nach jeder lokalen Änderung kurz warten und dann hochladen.
  let timer: number | undefined;
  onOutboxWrite(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void syncNow(), 1000);
  });

  // Prüfen, ob die Sitzung noch gilt (nur online).
  if (player && navigator.onLine) {
    call<{ player: Player | null }>("me")
      .then(({ player: p }) => {
        if (!p) emit({ needsLogin: true });
        else void syncNow();
      })
      .catch(() => void syncNow());
  }
}
