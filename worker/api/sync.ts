import { currentPlayer, error, json, readJson, type Handler } from "../lib/http";

/** Tabellen, die zwischen Geräten abgeglichen werden. */
export const TABLES = ["strengthAreas", "strengthExercises", "strengthSets", "hangboardSets"] as const;

/** Höchstens so viele Änderungen pro Anfrage (das Handy schickt größere Mengen in Teilen). */
export const MAX_CHANGES = 100;
const PULL_LIMIT = 1000;
const MAX_ROW_BYTES = 20_000;

export interface Change {
  table: string;
  id: string;
  op: "put" | "delete";
  row?: Record<string, unknown>;
}

interface PulledRow {
  tbl: string;
  id: string;
  data: string | null;
  deleted: number;
  rev: number;
}

function validChange(c: unknown): c is Change {
  if (!c || typeof c !== "object") return false;
  const v = c as Change;
  if (!(TABLES as readonly string[]).includes(v.table)) return false;
  if (typeof v.id !== "string" || v.id.length < 1 || v.id.length > 100) return false;
  if (v.op === "delete") return true;
  return v.op === "put" && !!v.row && typeof v.row === "object" && v.row.id === v.id;
}

/**
 * Abgleich in einem Schritt:
 * 1. Änderungen des Geräts speichern (alle mit derselben neuen Revisionsnummer).
 * 2. Alles zurückgeben, was neuer ist als `since` (auch von anderen Geräten).
 */
export const onRequestPost: Handler = async ({ request, env }) => {
  const player = await currentPlayer(request, env);
  if (!player) return error(401, "Bitte anmelden");

  const body = await readJson<{ since: number; changes: unknown[] }>(request);
  const since = typeof body.since === "number" && Number.isInteger(body.since) && body.since >= 0 ? body.since : 0;
  const changes = Array.isArray(body.changes) ? body.changes : [];
  if (changes.length > MAX_CHANGES) return error(413, `Höchstens ${MAX_CHANGES} Änderungen pro Anfrage`);
  if (!changes.every(validChange)) return error(400, "Ungültige Änderung");

  if (changes.length > 0) {
    const statements = [env.DB.prepare("UPDATE meta SET rev = rev + 1 WHERE id = 1")];
    for (const c of changes) {
      const data = c.op === "put" ? JSON.stringify(c.row) : null;
      if (data && data.length > MAX_ROW_BYTES) return error(413, "Eintrag ist zu groß");
      statements.push(
        env.DB.prepare(
          `INSERT INTO records (player_id, tbl, id, data, deleted, rev, updated_at)
           VALUES (?, ?, ?, ?, ?, (SELECT rev FROM meta WHERE id = 1), datetime('now'))
           ON CONFLICT (player_id, tbl, id) DO UPDATE SET
             data = excluded.data, deleted = excluded.deleted, rev = excluded.rev, updated_at = excluded.updated_at`,
        ).bind(player.id, c.table, c.id, data, c.op === "delete" ? 1 : 0),
      );
    }
    await env.DB.batch(statements); // eine Transaktion: alles oder nichts
  }

  const { results } = await env.DB.prepare(
    `SELECT tbl, id, data, deleted, rev FROM records
     WHERE player_id = ? AND rev > ? AND tbl IN (${TABLES.map(() => "?").join(", ")})
     ORDER BY rev LIMIT ?`,
  )
    .bind(player.id, since, ...TABLES, PULL_LIMIT)
    .all<PulledRow>();

  let rows = results;
  let more = false;
  if (rows.length === PULL_LIMIT) {
    // Die letzte Revision ist evtl. unvollständig: beim nächsten Abruf komplett holen.
    const lastRev = rows[rows.length - 1].rev;
    rows = rows.filter((r) => r.rev < lastRev);
    more = true;
  }
  const cursor = rows.length ? rows[rows.length - 1].rev : since;

  return json({
    cursor,
    more,
    changes: rows.map((r) => ({
      table: r.tbl,
      id: r.id,
      op: r.deleted ? "delete" : "put",
      row: r.data ? JSON.parse(r.data) : undefined,
    })),
  });
};
