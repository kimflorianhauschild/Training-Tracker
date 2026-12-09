import Dexie, { type DBCore, type DBCoreMutateRequest, type Table } from "dexie";

export interface StrengthArea {
  id?: string;
  name: string; // Muskelbereich, z. B. "Rücken"
  sortOrder: number; // Position in der Liste (Drag & Drop)
  createdAt: number;
}

export interface StrengthExercise {
  id?: string;
  areaId: string; // gehört zu einem StrengthArea
  name: string;
  sortOrder: number; // Position in der Liste (Drag & Drop)
  createdAt: number;
}

export interface StrengthSet {
  id?: string;
  exerciseId: string; // gehört zu einer StrengthExercise
  date: string; // ISO date (YYYY-MM-DD)
  reps: number | string;
  performanceType?: "reps" | "time";
  weightKg: number | "bodyweight";
  isPr?: boolean;
  notes?: string;
  createdAt: number;
}

export interface HangboardSet {
  id?: string;
  date: string; // ISO date (YYYY-MM-DD)
  grip: string; // e.g. "Half Crimp", "Open Hand", "Slopers"
  edgeMm: number; // Kantengröße in mm
  hangSec: number; // Haltezeit in Sekunden
  addedWeightKg: number; // Zusatzgewicht (kann negativ sein bei Entlastung)
  reps: number;
  notes?: string;
  createdAt: number;
}

export const DEFAULT_STRENGTH_AREAS = [
  "Schultern",
  "Rücken",
  "Bizeps",
  "Trizeps",
  "Unterarme",
  "Brust",
  "Beine",
  "Bauch"
];

/** Tabellen, die mit dem Server (Cloudflare D1) abgeglichen werden. */
export const SYNCED_TABLES = [
  "strengthAreas",
  "strengthExercises",
  "strengthSets",
  "hangboardSets"
] as const;
export type SyncedTable = (typeof SYNCED_TABLES)[number];

/** Eine lokale Änderung, die noch zum Server muss. */
export interface OutboxEntry {
  seq?: number;
  table: SyncedTable;
  id: string;
  op: "put" | "delete";
  row?: Record<string, unknown>;
}

const isSynced = (name: string): name is SyncedTable =>
  (SYNCED_TABLES as readonly string[]).includes(name);

/** Markiert Transaktionen, die Daten vom Server einspielen: Diese landen nicht im Ausgang. */
export const FROM_SERVER = Symbol("fromServer");

let outboxListener: (() => void) | null = null;

/** Wird nach jeder lokalen Änderung aufgerufen (für das automatische Hochladen). */
export function onOutboxWrite(listener: () => void) {
  outboxListener = listener;
}

function newId(): string {
  return crypto.randomUUID();
}

/**
 * Speichert jede Änderung an den Trainingstabellen zusätzlich im Ausgang
 * (`outbox`), in derselben Transaktion. So geht offline nichts verloren:
 * Der Ausgang wird hochgeladen, sobald wieder Netz da ist.
 */
function outboxMiddleware(down: DBCore): DBCore {
  return {
    ...down,
    transaction(stores, mode, options) {
      const scope =
        mode === "readwrite" && stores.some(isSynced) && !stores.includes("outbox")
          ? [...stores, "outbox"]
          : stores;
      return down.transaction(scope, mode, options);
    },
    table(name) {
      const table = down.table(name);
      if (!isSynced(name)) return table;
      const outbox = down.table("outbox");
      return {
        ...table,
        async mutate(req: DBCoreMutateRequest) {
          const trans = req.trans as unknown as Record<symbol, unknown>;
          if (trans[FROM_SERVER]) return table.mutate(req);

          const entries: OutboxEntry[] = [];
          if (req.type === "add" || req.type === "put") {
            for (const value of req.values as Record<string, unknown>[]) {
              if (value.id == null) value.id = newId();
              entries.push({ table: name, id: String(value.id), op: "put", row: { ...value } });
            }
          } else if (req.type === "delete") {
            for (const key of req.keys) entries.push({ table: name, id: String(key), op: "delete" });
          } else if (req.type === "deleteRange") {
            const keys = await table.query({
              trans: req.trans,
              values: false,
              query: { index: table.schema.primaryKey, range: req.range }
            });
            for (const key of keys.result) entries.push({ table: name, id: String(key), op: "delete" });
          }

          const result = await table.mutate(req);
          if (entries.length) {
            await outbox.mutate({ type: "add", trans: req.trans, values: entries });
            const notify = outboxListener;
            if (notify) {
              (req.trans as unknown as IDBTransaction).addEventListener("complete", () => notify());
            }
          }
          return result;
        }
      };
    }
  };
}

export class TrainingDB extends Dexie {
  strengthAreas!: Table<StrengthArea, string>;
  strengthExercises!: Table<StrengthExercise, string>;
  strengthSets!: Table<StrengthSet, string>;
  hangboardSets!: Table<HangboardSet, string>;
  outbox!: Table<OutboxEntry, number>;

  constructor() {
    // Eigener Name: Die alte Dexie-Cloud-Datenbank ("training-tracker-cloud") bleibt unangetastet.
    super("training-tracker-local");

    this.version(1).stores({
      strengthAreas: "id, sortOrder",
      strengthExercises: "id, areaId, sortOrder",
      strengthSets: "id, exerciseId, date",
      hangboardSets: "id, date, createdAt",
      outbox: "++seq"
    });

    this.use({ stack: "dbcore", name: "outbox", create: outboxMiddleware });
  }
}

export const db = new TrainingDB();
