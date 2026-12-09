# Training-Tracker

App zum Tracken des Trainingsfortschritts (Kraftsport und Hangboard). Läuft im Browser und lässt sich auf dem Smartphone als App installieren (PWA). Aufgebaut wie die Sudoku-App.

- **Frontend:** React + TypeScript + Vite, PWA über `vite-plugin-pwa`
- **Hosting und Backend:** ein Cloudflare Worker (`worker/`), der die App ausliefert und unter `/api` mit der D1-Datenbank `training-tracker` spricht
- **Offline:** Alle Einträge werden zuerst auf dem Gerät gespeichert (IndexedDB, `src/db.ts`) und in einem Ausgang vorgemerkt. Sobald Netz da ist, lädt `src/sync.ts` den Ausgang hoch und holt Änderungen von anderen Geräten ab. Oben rechts steht, wie viele Änderungen noch nicht hochgeladen sind.

## Anmeldung

Name + Passwort (4–64 Zeichen), wie in der Sudoku-App. Ein Konto anlegen kann nur, wer den **Einrichtungscode** kennt (Secret `SETUP_CODE` in Cloudflare). Passwörter werden mit PBKDF2 gehasht, die Sitzung liegt in einem HttpOnly-Cookie (180 Tage). Nach 5 falschen Passwörtern ist das Konto 15 Minuten gesperrt.

## Datenbank (D1)

Schema: `migrations/0001_init.sql`

- `players`, `sessions`: Konten und Anmeldungen
- `records`: alle Trainingsdaten, ein Datensatz je Bereich, Übung oder Satz (`tbl`, `id`, `data` als JSON). Gelöschte Einträge bleiben als `deleted = 1` stehen, damit andere Geräte das Löschen mitbekommen.
- `meta.rev`: fortlaufende Nummer; jedes Gerät holt sich alles, was neuer ist als seine zuletzt gesehene Nummer

API (`worker/api/`): `POST register`, `POST login`, `POST logout`, `GET me`, `POST sync`.

## Daten aus der alten App übernehmen

Die alte Version (GitHub Pages + Dexie Cloud) hat die Seite `sicherung.html`, die alle lokalen Trainingsdaten als JSON-Datei speichert. In der neuen App: oben rechts aufs Konto tippen → **Sicherung importieren** → Datei wählen. Die IDs bleiben erhalten, ein erneuter Import überschreibt nur und legt nichts doppelt an.

## Lokal starten

```sh
npm install
cp .dev.vars.example .dev.vars          # Einrichtungscode für lokal
npm run db:migrate:local
npm run dev:full                         # http://localhost:8787
```

## Einrichtung in Cloudflare

1. **D1-Datenbank** `training-tracker` anlegen (erledigt, ID steht in `wrangler.toml`).
2. **API-Token** unter *My Profile → API Tokens → Create Token → Custom token* mit dem Recht *Account → D1 → Edit*.
3. In GitHub unter *Settings → Secrets and variables → Actions* die Repository-Secrets `CLOUDFLARE_API_TOKEN` und `CLOUDFLARE_ACCOUNT_ID` anlegen.
4. Unter *Actions* den Workflow **„Datenbank einrichten / aktualisieren“** starten. Er legt die Tabellen an.
5. **Worker anlegen:** *Workers & Pages → Anwendung erstellen → Aus Git-Repository*, Repo `Training-Tracker`, Projektname `training-tracker`, Build-Befehl `npm run build`, Bereitstellungsbefehl `npx wrangler deploy`.
6. Im Worker *Einstellungen → Variablen und Geheimnisse*: `SETUP_CODE` als **Secret** anlegen.

Jeder Push auf `main` wird danach automatisch veröffentlicht. Der Branch `dev` und Pull Requests bekommen Vorschau-Versionen (siehe unten).

## Branches: `dev` und `main`

Wie bei der Sudoku-App:

- **`dev`** ist der Entwicklungs-Branch. Neue Arbeit landet per Pull Request auf `dev` (oder direkt dort).
- **`main`** ist die Live-App. Was fertig ist, kommt per Pull Request **`dev` → `main`** live.

| Branch | Adresse | Datenbank |
| --- | --- | --- |
| `main` | https://training-tracker.kim-hauschild.workers.dev | `training-tracker` (Live-Daten) |
| `dev` und Pull Requests | Vorschau-Adresse, z. B. `dev-training-tracker.kim-hauschild.workers.dev` | `training-tracker-dev` (Kopie) |

Vorschauen schreiben **nie** in die Live-Datenbank. Sie nutzen die Dev-Datenbank `training-tracker-dev` (Bindung im Block `[previews]` in `wrangler.toml`). Der Workflow **„Dev-Datenbank einrichten / auffüllen“** legt sie an, füllt sie einmal mit einer Kopie der Live-Daten (Konten inklusive, man meldet sich dort also mit demselben Namen und Passwort an) und wendet bei jedem Push auf `dev` neue Migrationen an. Manuell mit Häkchen „neu befüllen“ gestartet, ersetzt er die Dev-Daten durch eine frische Kopie. Migrationen für die Live-Datenbank laufen erst, wenn sie auf `main` ankommen.

Wichtig: In Cloudflare muss der Bereitstellungsbefehl für Nicht-Produktions-Branches `npx wrangler preview` sein. Mit `npx wrangler versions upload` würde eine Vorschau die Live-Datenbank benutzen. Als Sicherheitsnetz antwortet die API auf jeder `*.workers.dev`-Adresse außer der Live-Adresse nur, wenn die Variable `DB_KIND = "dev"` gesetzt ist (kommt aus `[previews.vars]`).
