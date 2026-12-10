import { hashPin, isValidName, isValidPassword } from "../lib/auth";
import { error, json, readJson, type Handler } from "../lib/http";
import { issueRecoveryCode } from "../lib/recovery";
import { startSession } from "../lib/session";

/** Neues Konto anlegen. Erfordert den Einrichtungscode (Secret SETUP_CODE). */
export const onRequestPost: Handler = async ({ request, env }) => {
  const body = await readJson<{ setupCode: string; name: string; pin: string }>(request);
  if (!env.SETUP_CODE) return error(500, "SETUP_CODE ist nicht gesetzt");
  if (typeof body.setupCode !== "string" || body.setupCode.trim() !== env.SETUP_CODE.trim()) {
    return error(403, "Einrichtungscode stimmt nicht");
  }
  if (!isValidName(body.name)) return error(400, "Name fehlt oder ist zu lang");
  if (!isValidPassword(body.pin)) return error(400, "Passwort muss 4 bis 64 Zeichen haben");

  const name = body.name.trim();
  const exists = await env.DB.prepare("SELECT 1 FROM players WHERE name = ?").bind(name).first();
  if (exists) return error(409, "Den Namen gibt es schon");

  const row = await env.DB.prepare("INSERT INTO players (name, pin_hash) VALUES (?, ?) RETURNING id, name")
    .bind(name, await hashPin(body.pin))
    .first<{ id: number; name: string }>();
  // Wiederherstellungscode für "Passwort vergessen". Schlägt das fehl (etwa weil die
  // Migration noch nicht gelaufen ist), wird das Konto trotzdem angelegt.
  let recoveryCode: string | null = null;
  try {
    recoveryCode = await issueRecoveryCode(env, row!.id);
  } catch (e) {
    console.error("Wiederherstellungscode fehlgeschlagen", e);
  }
  return startSession(env, row!, json({ player: row, recoveryCode }, { status: 201 }));
};
