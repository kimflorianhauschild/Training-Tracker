/**
 * Cloudflare Worker: beantwortet /api/* mit D1, alles andere liefert die
 * gebaute App aus dist/ (Static Assets, Single-Page-App-Fallback).
 */
import * as account from "./api/account";
import * as adminPlayers from "./api/admin/players";
import * as adminReset from "./api/admin/reset";
import * as login from "./api/login";
import * as logout from "./api/logout";
import * as me from "./api/me";
import * as password from "./api/password";
import * as prefs from "./api/prefs";
import * as recoveryCode from "./api/recovery-code";
import * as register from "./api/register";
import * as resetPassword from "./api/reset-password";
import * as sync from "./api/sync";
import { error, type Env, type Handler } from "./lib/http";

type Route = { onRequestGet?: Handler; onRequestPost?: Handler };

/** Adresse der Live-App. Nur sie darf mit der Live-Datenbank arbeiten. */
const LIVE_HOST = "training-tracker.kim-hauschild.workers.dev";

/**
 * Sicherheitsnetz: Eine Vorschau- oder Versions-Adresse (`…-training-tracker.….workers.dev`)
 * darf nur mit der Dev-Datenbank laufen (Variable DB_KIND = "dev" aus `[previews.vars]`).
 * Hängt sie doch an der Live-Datenbank, etwa weil Cloudflare `wrangler versions upload`
 * statt `wrangler preview` benutzt hat, antwortet die API nicht.
 */
function blocksLiveData(hostname: string, env: Env): boolean {
  if (env.DB_KIND === "dev") return false;
  return hostname.endsWith(".workers.dev") && hostname !== LIVE_HOST;
}

const routes: Record<string, Route> = {
  "/api/account": account,
  "/api/admin/players": adminPlayers,
  "/api/admin/reset": adminReset,
  "/api/login": login,
  "/api/logout": logout,
  "/api/me": me,
  "/api/password": password,
  "/api/prefs": prefs,
  "/api/recovery-code": recoveryCode,
  "/api/register": register,
  "/api/reset-password": resetPassword,
  "/api/sync": sync,
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname, hostname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (blocksLiveData(hostname, env)) {
      return error(503, "Diese Vorschau ist nicht mit der Dev-Datenbank verbunden und darf die Live-Daten nicht benutzen");
    }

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
