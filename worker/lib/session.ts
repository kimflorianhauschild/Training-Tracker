import { SESSION_DAYS, newToken, sessionCookie, sha256 } from "./auth";
import type { Env, Player } from "./http";

/** Legt eine Sitzung an und hängt das Cookie an die Antwort. */
export async function startSession(env: Env, player: Player, response: Response): Promise<Response> {
  const token = newToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now')"),
    env.DB.prepare(`INSERT INTO sessions (token_hash, player_id, expires_at)
                    VALUES (?, ?, datetime('now', '+${SESSION_DAYS} days'))`).bind(await sha256(token), player.id),
  ]);
  response.headers.append("Set-Cookie", sessionCookie(token, SESSION_DAYS * 86400));
  return response;
}
