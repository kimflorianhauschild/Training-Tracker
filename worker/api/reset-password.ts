import { isValidName, isValidPassword } from "../lib/auth";
import { error, json, readJson, type Handler } from "../lib/http";
import { checkRecoveryCode, issueRecoveryCode, setPassword } from "../lib/recovery";
import { startSession } from "../lib/session";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

/**
 * "Passwort vergessen": Name + Wiederherstellungscode + neues Passwort.
 * Fehlversuche zählen wie bei der Anmeldung (gleiche Sperre). Der Code gilt nur einmal:
 * Danach gibt es einen neuen, den die App einmal anzeigt.
 */
export const onRequestPost: Handler = async ({ request, env }) => {
  const body = await readJson<{ name: string; code: string; pin: string }>(request);
  if (!isValidName(body.name) || typeof body.code !== "string") return error(400, "Name und Code angeben");
  if (!isValidPassword(body.pin)) return error(400, "Passwort muss 4 bis 64 Zeichen haben");

  const player = await env.DB.prepare(
    `SELECT id, name, failed_attempts,
            (locked_until IS NOT NULL AND locked_until > datetime('now')) AS locked
     FROM players WHERE name = ?`,
  )
    .bind(body.name.trim())
    .first<{ id: number; name: string; failed_attempts: number; locked: number }>();

  if (!player) return error(401, "Name oder Code falsch");
  if (player.locked) return error(429, `Zu viele Fehlversuche. Bitte ${LOCK_MINUTES} Minuten warten.`);

  if (!(await checkRecoveryCode(env, player.id, body.code))) {
    const attempts = player.failed_attempts + 1;
    await env.DB.prepare(
      `UPDATE players SET failed_attempts = ?,
              locked_until = CASE WHEN ? >= ${MAX_ATTEMPTS} THEN datetime('now', '+${LOCK_MINUTES} minutes') END
       WHERE id = ?`,
    )
      .bind(attempts >= MAX_ATTEMPTS ? 0 : attempts, attempts, player.id)
      .run();
    return error(401, "Name oder Code falsch");
  }

  await setPassword(env, player.id, body.pin);
  const recoveryCode = await issueRecoveryCode(env, player.id);
  const me = { id: player.id, name: player.name };
  return startSession(env, me, json({ player: me, recoveryCode }));
};
