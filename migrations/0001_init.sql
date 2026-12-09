-- Konten: Anmeldung mit Name + Passwort (wie in der Sudoku-App)
CREATE TABLE players (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pin_hash TEXT NOT NULL,          -- PBKDF2-SHA256, Format: iterations:salt:hash (base64)
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,      -- SHA-256 des Cookie-Tokens, das Token selbst wird nicht gespeichert
  player_id INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_player_idx ON sessions (player_id);

-- Fortlaufende Revisionsnummer: Jede Speicherung bekommt eine höhere Nummer.
-- Geräte holen sich alles, was neuer ist als ihre zuletzt gesehene Nummer.
CREATE TABLE meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rev INTEGER NOT NULL
);
INSERT INTO meta (id, rev) VALUES (1, 0);

-- Trainingsdaten: ein Datensatz je Bereich, Übung oder Satz.
-- tbl = strengthAreas | strengthExercises | strengthSets | hangboardSets
-- data = der Datensatz als JSON (wie in der App), bei gelöschten Einträgen NULL.
CREATE TABLE records (
  player_id INTEGER NOT NULL REFERENCES players (id) ON DELETE CASCADE,
  tbl TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (player_id, tbl, id)
);
CREATE INDEX records_player_rev_idx ON records (player_id, rev);
