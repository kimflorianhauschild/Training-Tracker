import { COOKIE, readCookie, sha256 } from "./auth";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Code, den man zum Anlegen eines Kontos braucht (Cloudflare Secret). */
  SETUP_CODE?: string;
  /** "dev" in Vorschauen mit der Dev-Datenbank (`[previews.vars]` in wrangler.toml). */
  DB_KIND?: string;
}

export type Handler = (ctx: { request: Request; env: Env }) => Promise<Response>;

export interface Player {
  id: number;
  name: string;
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export const error = (status: number, message: string) => json({ error: message }, { status });

export async function readJson<T>(request: Request): Promise<Partial<T>> {
  try {
    return (await request.json()) as Partial<T>;
  } catch {
    return {};
  }
}

/** Angemeldete Person aus dem Sitzungs-Cookie, sonst null. */
export async function currentPlayer(request: Request, env: Env): Promise<Player | null> {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT p.id, p.name FROM sessions s JOIN players p ON p.id = s.player_id
     WHERE s.token_hash = ? AND s.expires_at > datetime('now')`,
  )
    .bind(await sha256(token))
    .first<Player>();
}
