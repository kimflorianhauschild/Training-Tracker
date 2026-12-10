import { currentPlayer, error, json, type Handler } from "../lib/http";
import { hasRecoveryCode, isAdmin } from "../lib/recovery";

/** Zusatzinfos fürs Konto-Fenster: Verwalter? Wiederherstellungscode vorhanden? */
export const onRequestGet: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  return json({ admin: await isAdmin(env, player), hasRecoveryCode: await hasRecoveryCode(env, player.id) });
};
