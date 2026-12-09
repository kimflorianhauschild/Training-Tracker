/**
 * Cloudflare Worker: beantwortet /api/* mit D1, alles andere liefert die
 * gebaute App aus dist/ (Static Assets, Single-Page-App-Fallback).
 */
import * as login from "./api/login";
import * as logout from "./api/logout";
import * as me from "./api/me";
import * as register from "./api/register";
import * as sync from "./api/sync";
import { error, type Env, type Handler } from "./lib/http";

type Route = { onRequestGet?: Handler; onRequestPost?: Handler };

const routes: Record<string, Route> = {
  "/api/login": login,
  "/api/logout": logout,
  "/api/me": me,
  "/api/register": register,
  "/api/sync": sync,
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const route = routes[pathname];
    if (!route) return error(404, "Unbekannter Endpunkt");
    const handler =
      request.method === "GET" ? route.onRequestGet : request.method === "POST" ? route.onRequestPost : undefined;
    if (!handler) return error(405, "Methode nicht erlaubt");
    try {
      return await handler({ request, env });
    } catch (e) {
      console.error(e);
      return error(500, "Serverfehler");
    }
  },
} satisfies ExportedHandler<Env>;
