import { isValidName, verifyPin } from "../lib/auth";
import { error, json, readJson, type Handler } from "../lib/http";
import { startSession } from "../lib/session";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export const onRequestPost: Handler = async ({ request, env }) => {
  const body = await readJson<{ name: string; pin: string }>(request);
  if (!isValidName(body.name) || typeof body.pin !== "string") return error(400, "Name und Passwort angeben");

  const player = await env.DB.prepare(
    `SELECT id, name, pin_hash, failed_attempts,
            (locked_until IS NOT NULL AND locked_until > datetime('now')) AS locked
     FROM players WHERE name = ?`,
  )
    .bind(body.name.trim())
    .first<{ id: number; name: string; pin_hash: string; failed_attempts: number; locked: number }>();

  if (!player) return error(401, "Name oder Passwort falsch");
  if (player.locked) return error(429, `Zu viele Fehlversuche. Bitte ${LOCK_MINUTES} Minuten warten.`);

  if (!(await verifyPin(body.pin, player.pin_hash))) {
    const attempts = player.failed_attempts + 1;
    await env.DB.prepare(
      `UPDATE players SET failed_attempts = ?,
              locked_until = CASE WHEN ? >= ${MAX_ATTEMPTS} THEN datetime('now', '+${LOCK_MINUTES} minutes') END
       WHERE id = ?`,
    )
      .bind(attempts >= MAX_ATTEMPTS ? 0 : attempts, attempts, player.id)
      .run();
    return error(401, "Name oder Passwort falsch");
  }

  await env.DB.prepare("UPDATE players SET failed_attempts = 0, locked_until = NULL WHERE id = ?").bind(player.id).run();
  const me = { id: player.id, name: player.name };
  return startSession(env, me, json({ player: me }));
};
