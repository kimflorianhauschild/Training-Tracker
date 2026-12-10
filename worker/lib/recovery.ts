/** Wiederherstellungscodes und Verwaltung (Admin) für "Passwort vergessen". */
import { hashPin, verifyPin } from "./auth";
import type { Env, Player } from "./http";

// Ohne 0/O, 1/I/L: gut abzuschreiben. 12 Zeichen aus 31 ≈ 59 Bit.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** Neuer Code im Format XXXX-XXXX-XXXX. */
export function newRecoveryCode(): string {
  const out: string[] = [];
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  for (const b of bytes) {
    if (b >= 248) continue; // 248 = 8 * 31, sonst ungleich verteilt
    out.push(ALPHABET[b % ALPHABET.length]);
    if (out.length === 12) break;
  }
  if (out.length < 12) return newRecoveryCode();
  return `${out.slice(0, 4).join("")}-${out.slice(4, 8).join("")}-${out.slice(8).join("")}`;
}

/** Eingabe vereinheitlichen: Groß/klein, Leerzeichen und Bindestriche egal. */
export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

/** Erzeugt einen neuen Code für das Konto (ersetzt einen alten) und gibt ihn zurück. */
export async function issueRecoveryCode(env: Env, playerId: number): Promise<string> {
  const code = newRecoveryCode();
  await env.DB.prepare(
    `INSERT INTO recovery_codes (player_id, code_hash) VALUES (?, ?)
     ON CONFLICT (player_id) DO UPDATE SET code_hash = excluded.code_hash, created_at = datetime('now')`,
  )
    .bind(playerId, await hashPin(normalizeCode(code)))
    .run();
  return code;
}

export async function checkRecoveryCode(env: Env, playerId: number, code: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT code_hash FROM recovery_codes WHERE player_id = ?")
    .bind(playerId)
    .first<{ code_hash: string }>();
  return !!row && (await verifyPin(normalizeCode(code), row.code_hash));
}

export async function hasRecoveryCode(env: Env, playerId: number): Promise<boolean> {
  try {
    return !!(await env.DB.prepare("SELECT 1 FROM recovery_codes WHERE player_id = ?").bind(playerId).first());
  } catch {
    return false; // Migration noch nicht gelaufen
  }
}

/**
 * Verwalter (Admin) ist das älteste Konto, also das zuerst angelegte (Kims Konto).
 * Kein eigenes Feld nötig, bestehende Konten bleiben unverändert.
 */
export async function isAdmin(env: Env, player: Player): Promise<boolean> {
  const row = await env.DB.prepare("SELECT MIN(id) AS id FROM players").first<{ id: number }>();
  return row?.id === player.id;
}

/** Neues Passwort setzen: Sperre aufheben und alle Sitzungen des Kontos beenden. */
export async function setPassword(env: Env, playerId: number, password: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("UPDATE players SET pin_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?").bind(
      await hashPin(password),
      playerId,
    ),
    env.DB.prepare("DELETE FROM sessions WHERE player_id = ?").bind(playerId),
  ]);
}
