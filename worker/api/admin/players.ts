import { currentPlayer, error, json, type Handler } from "../../lib/http";
import { isAdmin } from "../../lib/recovery";

/** Alle Konten für "Konten verwalten" (nur für den Verwalter). */
export const onRequestGet: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  if (!(await isAdmin(env, player))) return error(403, "Nur für den Verwalter");
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.created_at AS createdAt,
            EXISTS (SELECT 1 FROM recovery_codes r WHERE r.player_id = p.id) AS hasRecoveryCode
     FROM players p ORDER BY p.name COLLATE NOCASE`,
  ).all<{ id: number; name: string; createdAt: string; hasRecoveryCode: number }>();
  return json({
    players: results.map((p) => ({ ...p, hasRecoveryCode: !!p.hasRecoveryCode, me: p.id === player.id })),
  });
};
