import { isValidPassword } from "../../lib/auth";
import { currentPlayer, error, json, readJson, type Handler } from "../../lib/http";
import { isAdmin, setPassword } from "../../lib/recovery";

/**
 * Verwalter setzt ein neues Passwort für ein anderes Konto. Dessen Sitzungen werden
 * beendet; die Trainingsdaten bleiben unberührt (Einträge, die auf dem Gerät noch nicht
 * hochgeladen sind, gehen nach dem neuen Anmelden ganz normal hoch).
 */
export const onRequestPost: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  if (!(await isAdmin(env, player))) return error(403, "Nur für den Verwalter");
  const body = await readJson<{ playerId: number; pin: string }>(request);
  if (typeof body.playerId !== "number") return error(400, "Konto fehlt");
  if (body.playerId === player.id) return error(400, "Dein eigenes Passwort änderst du unter „Passwort ändern“");
  if (!isValidPassword(body.pin)) return error(400, "Passwort muss 4 bis 64 Zeichen haben");
  const exists = await env.DB.prepare("SELECT 1 FROM players WHERE id = ?").bind(body.playerId).first();
  if (!exists) return error(404, "Konto nicht gefunden");
  await setPassword(env, body.playerId, body.pin);
  return json({ ok: true });
};
