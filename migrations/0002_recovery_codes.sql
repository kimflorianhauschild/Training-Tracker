-- Wiederherstellungscodes für "Passwort vergessen".
-- Eigene Tabelle statt neuer Spalte in players: Anmelden und Abgleich lesen sie nie,
-- bestehende Konten funktionieren also auch, solange die Migration noch nicht gelaufen ist.
-- Gespeichert wird nur ein Hash (PBKDF2 wie beim Passwort), der Code selbst nie.
CREATE TABLE recovery_codes (
  player_id INTEGER PRIMARY KEY REFERENCES players (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
