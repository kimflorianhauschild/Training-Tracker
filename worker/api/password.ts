import { isValidPassword, verifyPin } from "../lib/auth";
import { currentPlayer, error, json, readJson, type Handler } from "../lib/http";
import { setPassword } from "../lib/recovery";
import { startSession } from "../lib/session";

/** Eigenes Passwort ändern. Andere Geräte werden dabei abgemeldet, dieses bleibt angemeldet. */
export const onRequestPost: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  const body = await readJson<{ current: string; pin: string }>(request);
  if (!isValidPassword(body.pin)) return error(400, "Neues Passwort muss 4 bis 64 Zeichen haben");

  const row = await env.DB.prepare("SELECT pin_hash FROM players WHERE id = ?")
    .bind(player.id)
    .first<{ pin_hash: string }>();
  if (typeof body.current !== "string" || !row || !(await verifyPin(body.current, row.pin_hash))) {
    return error(403, "Aktuelles Passwort stimmt nicht");
  }
  await setPassword(env, player.id, body.pin);
  return startSession(env, player, json({ ok: true }));
};
