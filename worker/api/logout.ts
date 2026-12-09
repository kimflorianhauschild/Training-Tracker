import { COOKIE, readCookie, sessionCookie, sha256 } from "../lib/auth";
import { json, type Handler } from "../lib/http";

export const onRequestPost: Handler = async ({ request, env }) => {
  const token = readCookie(request, COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return json({ ok: true }, { headers: { "Set-Cookie": sessionCookie("", 0) } });
};
