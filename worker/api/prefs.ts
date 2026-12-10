import { currentPlayer, error, json, readJson, type Handler } from "../lib/http";

/**
 * Einstellungen pro Konto, die auf jedem Gerät gelten sollen. Bisher nur:
 * welche Einführungs-Touren (Tutorial) schon angesehen wurden.
 *
 * Gespeichert in der Tabelle `records` unter tbl = "prefs" (keine neue Migration nötig).
 * Der Abgleich (/api/sync) liefert nur die Trainingstabellen aus, diese Zeile also nie.
 */
const TBL = "prefs";
const ID = "tutorial";
const MAX_TOURS = 20;

interface Prefs {
  tours: string[];
}

export const onRequestGet: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  const row = await env.DB.prepare(
    "SELECT data FROM records WHERE player_id = ? AND tbl = ? AND id = ? AND deleted = 0",
  )
    .bind(player.id, TBL, ID)
    .first<{ data: string | null }>();
  let tours: string[] = [];
  try {
    const parsed = row?.data ? (JSON.parse(row.data) as Partial<Prefs>) : {};
    if (Array.isArray(parsed.tours)) tours = parsed.tours.filter((t) => typeof t === "string");
  } catch {
    // beschädigter Eintrag: wie „noch nichts gesehen“
  }
  return json({ tours });
};

export const onRequestPost: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");
  const body = await readJson<Prefs>(request);
  const tours = body.tours;
  if (
    !Array.isArray(tours) ||
    tours.length > MAX_TOURS ||
    !tours.every((t) => typeof t === "string" && t.length > 0 && t.length <= 40)
  ) {
    return error(400, "Ungültige Einstellungen");
  }
  const data = JSON.stringify({ tours: [...new Set(tours)] });
  await env.DB.prepare(
    `INSERT INTO records (player_id, tbl, id, data, deleted, rev, updated_at)
     VALUES (?, ?, ?, ?, 0, 0, datetime('now'))
     ON CONFLICT (player_id, tbl, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(player.id, TBL, ID, data)
    .run();
  return json({ ok: true });
};
