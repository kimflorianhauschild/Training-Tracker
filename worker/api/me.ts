import { currentPlayer, json, type Handler } from "../lib/http";

export const onRequestGet: Handler = async ({ request, env }) =>
  json({ player: await currentPlayer(request, env) });
