import { currentPlayer, error, json, type Handler } from "../lib/http";
import { issueRecoveryCode } from "../lib/recovery";

/** Neuen Wiederherstellungscode erzeugen (ein alter verliert damit seine Gültigkeit). */
export const onRequestPost: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  return json({ recoveryCode: await issueRecoveryCode(env, player.id) });
};
