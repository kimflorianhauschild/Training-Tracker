import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DatePicker from "./DatePicker";
import { useBackHandler } from "./back";
import {
  ApiError,
  importBackup,
  login,
  logout,
  register,
  startAutoSync,
  syncNow,
  useSyncStatus
} from "./sync";
import {
  db,
  DEFAULT_STRENGTH_AREAS,
  type StrengthArea,
  type StrengthExercise,
  type StrengthSet
} from "./db";

type Screen =
  | { name: "areas" }
  | { name: "exercises"; areaId: string; areaName: string }
  | {
      name: "exercise";
      areaId: string;
      areaName: string;
      exerciseId: string;
      exerciseName: string;
    };

type ConfirmRequest = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
};

type EditNameRequest = {
  title: string;
  label: string;
  value: string;
  onSave: (name: string) => void | Promise<void>;
};

/** Heutiges Datum als YYYY-MM-DD in der Ortszeit des Geräts (nicht UTC). */
function today(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

function formatNumber(value: number | string): string {
  const numericValue =
    typeof value === "number"
      ? value
      : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(numericValue)) {
    return String(value).replace(".", ",");
  }
  return numericValue.toLocaleString("de-DE", {
    maximumFractionDigits: 2
  });
}

function formatWeight(value: number | string | "bodyweight"): string {
  return value === "bodyweight" ? "Körpergewicht" : `${formatNumber(value)} kg`;
}

function formatStrengthPerformance(set: StrengthSet): string {
  if (set.performanceType === "time") {
    return `${set.reps} mit ${formatWeight(set.weightKg)}`;
  }
  return `${formatNumber(set.reps)} × ${formatWeight(set.weightKg)}`;
}

function groupByDate<T extends { date: string }>(items: T[]): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const arr = map.get(item.date) ?? [];
    arr.push(item);
    map.set(item.date, arr);
  }
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

function useUndoDelete<T>(
  deleteItem: (item: T) => Promise<void>,
  restoreItem: (item: T) => Promise<void>
) {
  const [deletedItem, setDeletedItem] = useState<T | null>(null);
  const timeoutRef = useRef<number>();

  useEffect(() => {
    return () => {
      if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    };
  }, []);

  async function remove(item: T) {
    await deleteItem(item);
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    setDeletedItem(item);
    timeoutRef.current = window.setTimeout(() => setDeletedItem(null), 5000);
  }

  async function undo() {
    if (deletedItem == null) return;
    const item = deletedItem;
    if (timeoutRef.current != null) window.clearTimeout(timeoutRef.current);
    setDeletedItem(null);
    await restoreItem(item);
  }

  return { deletedItem, remove, undo };
}

function UndoToast({ onUndo }: { onUndo: () => void }) {
  return (
    <div className="undo-toast" role="status">
      <span>Eintrag gelöscht</span>
      <button type="button" onClick={onUndo}>
        Rückgängig
      </button>
    </div>
  );
}

const SCREENS_KEY = "trainingTracker.screens.v1";

function isScreen(value: unknown): value is Screen {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  switch (v.name) {
    case "areas":
      return true;
    case "exercises":
      return typeof v.areaId === "string" && typeof v.areaName === "string";
    case "exercise":
      return (
        typeof v.areaId === "string" &&
        typeof v.areaName === "string" &&
        typeof v.exerciseId === "string" &&
        typeof v.exerciseName === "string"
      );
    default:
      return false;
  }
}

function loadScreens(): Screen[] {
  try {
    const raw = localStorage.getItem(SCREENS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      // Ältere Versionen hatten eine Startseite und einen Hangboard-Bereich.
      // Diese Einträge überspringen, damit die App direkt im Kraftsport startet.
      const kept = parsed.filter(
        (s) =>
          !(s && typeof s === "object" && (s.name === "home" || s.name === "hangboard"))
      );
      if (kept.length > 0 && kept.every(isScreen) && kept[0].name === "areas") {
        return kept;
      }
    }
  } catch {
    // ungültiger Eintrag: im Kraftsport beginnen
  }
  return [{ name: "areas" }];
}

function saveScreens(screens: Screen[]) {
  try {
    localStorage.setItem(SCREENS_KEY, JSON.stringify(screens));
  } catch {
    // Speicher voll oder gesperrt: dann eben ohne Merken
  }
}

/** Eine geöffnete Unterseite: Die Zurück-Geste führt eine Ebene zurück, statt die App zu verlassen. */
function BackLayer({ onBack }: { onBack: () => void }) {
  useBackHandler(true, onBack);
  return null;
}

export default function App() {
  const sync = useSyncStatus();
  const [accountOpen, setAccountOpen] = useState(false);
  const [screens, setScreens] = useState<Screen[]>(loadScreens);
  const screen = screens[screens.length - 1];
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(
    null
  );
  const [editNameRequest, setEditNameRequest] =
    useState<EditNameRequest | null>(null);

  // Zuletzt offene Seite merken, damit die App nach dem Neustart dort weitermacht.
  useEffect(() => {
    saveScreens(screens);
  }, [screens]);

  useEffect(() => {
    startAutoSync();
  }, []);

  function navigate(nextScreen: Screen) {
    setScreens((current) => [...current, nextScreen]);
  }

  function goBackScreen() {
    setScreens((current) =>
      current.length > 1 ? current.slice(0, -1) : current
    );
  }

  const baseTitle =
    screen.name === "exercises"
      ? screen.areaName
      : screen.name === "exercise"
        ? screen.exerciseName
        : "Kraftsport";
  const title = baseTitle;

  if (!sync.player) {
    return (
      <div className="app">
        <header className="header">
          <div className="header-top">
            <h1>Training Tracker</h1>
          </div>
        </header>
        <LoginScreen />
      </div>
    );
  }

  return (
    <div className="app">
      {screens.slice(1).map((_, i) => (
        <BackLayer key={i} onBack={goBackScreen} />
      ))}
      <header className="header">
        <div className="header-top">
          <h1>{title}</h1>
          <AccountButton onOpen={() => setAccountOpen(true)} />
        </div>
      </header>

      <main className="content">
        {screen.name === "areas" && (
          <StrengthAreasView
            onRequestConfirm={(request) => setConfirmRequest(request)}
            onRequestEdit={(request) => setEditNameRequest(request)}
            onOpen={(areaId, areaName) =>
              navigate({ name: "exercises", areaId, areaName })
            }
          />
        )}
        {screen.name === "exercises" && (
          <StrengthExercisesView
            areaId={screen.areaId}
            onRequestConfirm={(request) => setConfirmRequest(request)}
            onRequestEdit={(request) => setEditNameRequest(request)}
            onOpen={(exerciseId, exerciseName) =>
              navigate({
                name: "exercise",
                areaId: screen.areaId,
                areaName: screen.areaName,
                exerciseId,
                exerciseName
              })
            }
          />
        )}
        {screen.name === "exercise" && (
          <StrengthExerciseView
            exerciseId={screen.exerciseId}
          />
        )}
      </main>

      {sync.needsLogin && <LoginScreen relogin={sync.player.name} />}
      {accountOpen && <AccountDialog onClose={() => setAccountOpen(false)} />}
      {confirmRequest && (
        <ConfirmDialog
          request={confirmRequest}
          onClose={() => setConfirmRequest(null)}
        />
      )}
      {editNameRequest && (
        <EditNameDialog
          request={editNameRequest}
          onClose={() => setEditNameRequest(null)}
        />
      )}
    </div>
  );
}

function LoginScreen({ relogin }: { relogin?: string }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState(relogin ?? "");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "login") await login(name.trim(), password);
      else await register(setupCode, name.trim(), password);
    } catch (err) {
      setMessage(
        err instanceof ApiError
          ? err.message
          : "Keine Verbindung zum Server. Bitte später noch einmal versuchen."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <form className="modal card" onSubmit={submit}>
        <h2 className="modal-title">
          {mode === "login" ? "Anmelden" : "Konto anlegen"}
        </h2>
        {relogin && (
          <p className="modal-text">
            Deine Anmeldung ist abgelaufen. Deine Einträge auf diesem Gerät
            bleiben erhalten und werden nach dem Anmelden hochgeladen.
          </p>
        )}
        {message && <p className="modal-alert error">{message}</p>}
        {mode === "register" && (
          <label className="modal-field">
            Einrichtungscode
            <input
              value={setupCode}
              onChange={(e) => setSetupCode(e.target.value)}
              autoComplete="off"
              required
            />
          </label>
        )}
        <label className="modal-field">
          Name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="username"
            required
            autoFocus={!relogin}
          />
        </label>
        <label className="modal-field">
          Passwort
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={4}
            maxLength={64}
            required
            autoFocus={!!relogin}
          />
        </label>
        <div className="modal-actions">
          {!relogin && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setMessage(null);
              }}
            >
              {mode === "login" ? "Konto anlegen" : "Zur Anmeldung"}
            </button>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Bitte warten ..." : mode === "login" ? "Anmelden" : "Anlegen"}
          </button>
        </div>
      </form>
    </div>
  );
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function AccountDialog({ onClose }: { onClose: () => void }) {
  useBackHandler(true, onClose);
  const status = useSyncStatus();
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(
    null
  );
  const [confirmLogout, setConfirmLogout] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  let tone: "ok" | "busy" | "warn" | "error";
  let state: string;
  if (status.syncing) {
    tone = "busy";
    state = "Wird abgeglichen ...";
  } else if (status.error) {
    tone = "error";
    state = "Fehler beim Abgleich";
  } else if (status.offline) {
    tone = "warn";
    state = "Offline";
  } else if (pending > 0) {
    tone = "warn";
    state = "Wartet auf Upload";
  } else if (status.lastSync) {
    tone = "ok";
    state = "Alles abgeglichen";
  } else {
    tone = "warn";
    state = "Noch nicht abgeglichen";
  }
  const detail = status.error
    ? status.error
    : pending > 0
      ? `${pending} Änderung${pending === 1 ? "" : "en"} ${status.offline ? "lokal gespeichert, werden später hochgeladen" : "noch nicht hochgeladen"}`
      : status.lastSync
        ? `Zuletzt um ${formatTime(status.lastSync)} Uhr`
        : status.offline
          ? "Einträge werden lokal gespeichert."
          : "";
  const name = status.player?.name ?? "";
  const initial = name.trim().charAt(0).toUpperCase() || "?";

  async function onImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const { counts } = await importBackup(file);
      setMessage({
        type: "info",
        text: `Importiert: ${counts.strengthAreas} Bereiche, ${counts.strengthExercises} Übungen, ${counts.strengthSets} Sätze, ${counts.hangboardSets} Hangboard-Einträge. Sie werden jetzt hochgeladen.`
      });
    } catch (err) {
      setMessage({
        type: "error",
        text: err instanceof Error ? err.message : String(err)
      });
    }
  }

  async function doLogout() {
    await logout();
    onClose();
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal card account-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="account-close"
          aria-label="Schließen"
          onClick={onClose}
        >
          ✕
        </button>

        <div className="account-head">
          <div className="account-avatar" aria-hidden="true">
            {initial}
          </div>
          <div className="account-who">
            <h2 id="account-title" className="account-name">
              {name}
            </h2>
            <span className="account-sub">Angemeldet</span>
          </div>
        </div>

        <div className={"account-status tone-" + tone}>
          <span className="status-dot" aria-hidden="true" />
          <div className="status-text">
            <strong>{state}</strong>
            {detail && <span>{detail}</span>}
          </div>
        </div>

        {message && (
          <p className={"modal-alert " + message.type}>{message.text}</p>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={onImport}
        />

        <div className="account-menu">
          <button
            type="button"
            className="account-row"
            onClick={() => void syncNow()}
            disabled={status.syncing}
          >
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" /></svg>
            </span>
            <span className="row-label">Jetzt abgleichen</span>
          </button>
          <button
            type="button"
            className="account-row"
            onClick={() => fileRef.current?.click()}
          >
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></svg>
            </span>
            <span className="row-label">Sicherung importieren</span>
          </button>
          <button
            type="button"
            className="account-row danger"
            onClick={() => setConfirmLogout(true)}
          >
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></svg>
            </span>
            <span className="row-label">Abmelden</span>
          </button>
        </div>

        {confirmLogout && (
          <div className="account-confirm">
            <p>
              {pending > 0
                ? `Achtung: ${pending} Änderung${pending === 1 ? "" : "en"} sind noch nicht hochgeladen und gehen beim Abmelden verloren.`
                : "Die Daten werden von diesem Gerät entfernt. Auf dem Server bleiben sie erhalten."}
            </p>
            <div className="account-confirm-actions">
              <button
                type="button"
                className="ghost"
                onClick={() => setConfirmLogout(false)}
              >
                Abbrechen
              </button>
              <button type="button" className="danger-button" onClick={doLogout}>
                Abmelden
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ConfirmDialog({
  request,
  onClose
}: {
  request: ConfirmRequest;
  onClose: () => void;
}) {
  useBackHandler(true, onClose);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  async function confirm() {
    setBusy(true);
    await request.onConfirm();
    onClose();
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal card confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
      >
        <div className="confirm-icon" aria-hidden="true">
          !
        </div>
        <h2 id="confirm-title" className="modal-title">
          {request.title}
        </h2>
        <p id="confirm-message" className="modal-text">
          {request.message}
        </p>
        <div className="modal-actions confirm-actions">
          <button
            type="button"
            className="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Abbrechen
          </button>
          <button
            type="button"
            className="danger-button"
            onClick={confirm}
            disabled={busy}
            autoFocus
          >
            {busy ? "Wird gelöscht ..." : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function EditNameDialog({
  request,
  onClose
}: {
  request: EditNameRequest;
  onClose: () => void;
}) {
  useBackHandler(true, onClose);
  const [value, setValue] = useState(request.value);
  const [busy, setBusy] = useState(false);
  const trimmedValue = value.trim();
  const canSave = trimmedValue.length > 0 && trimmedValue !== request.value;

  useEffect(() => {
    setValue(request.value);
    setBusy(false);
  }, [request]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!canSave) return;
    setBusy(true);
    await request.onSave(trimmedValue);
    onClose();
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <form
        className="modal card edit-dialog"
        onSubmit={save}
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-title"
      >
        <h2 id="edit-title" className="modal-title">
          {request.title}
        </h2>
        <label className="modal-field">
          {request.label}
          <input
            type="text"
            value={value}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <div className="modal-actions confirm-actions">
          <button
            type="button"
            className="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Abbrechen
          </button>
          <button
            type="submit"
            className="primary"
            disabled={!canSave || busy}
          >
            {busy ? "Wird gespeichert ..." : "Speichern"}
          </button>
        </div>
      </form>
    </div>
  );
}

function AccountButton({ onOpen }: { onOpen: () => void }) {
  const status = useSyncStatus();
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const problem = status.error != null || status.needsLogin;
  const label = problem
    ? "Sync-Fehler"
    : pending > 0
      ? status.offline
        ? `Offline · ${pending}`
        : `Lädt hoch · ${pending}`
      : status.player?.name ?? "Konto";
  return (
    <button
      className={"account" + (problem ? " account-problem" : "")}
      onClick={onOpen}
      aria-label="Konto und Abgleich"
    >
      <span className="account-label">{label}</span>
    </button>
  );
}

function SortableList<T extends { id?: string }>({
  items,
  onReorder,
  renderItem
}: {
  items: T[];
  onReorder: (ordered: T[]) => void;
  renderItem: (item: T) => React.ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 6 }
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates
    })
  );

  function handleDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((i) => i.id === active.id);
    const newIndex = items.findIndex((i) => i.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    onReorder(arrayMove(items, oldIndex, newIndex));
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={items.map((i) => i.id as string)}
        strategy={verticalListSortingStrategy}
      >
        <div className="list">
          {items.map((item) => (
            <SortableRow key={item.id} id={item.id as string}>
              {renderItem(item)}
            </SortableRow>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableRow({
  id,
  children
}: {
  id: string;
  children: React.ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
    zIndex: isDragging ? 1 : undefined
  };

  return (
    <div ref={setNodeRef} style={style} className="list-item">
      <button
        className="drag-handle"
        aria-label="Zum Verschieben ziehen"
        {...attributes}
        {...listeners}
      >
        ⠿
      </button>
      {children}
    </div>
  );
}

function StrengthAreasView({
  onRequestConfirm,
  onRequestEdit,
  onOpen
}: {
  onRequestConfirm: (request: ConfirmRequest) => void;
  onRequestEdit: (request: EditNameRequest) => void;
  onOpen: (areaId: string, areaName: string) => void;
}) {
  const [name, setName] = useState("");
  const [formOpen, setFormOpen] = useState(true);

  const areas = useLiveQuery(
    () => db.strengthAreas.orderBy("sortOrder").toArray(),
    []
  );

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const maxOrder = (areas ?? []).reduce(
      (m, a) => Math.max(m, a.sortOrder),
      -1
    );
    await db.strengthAreas.add({
      name: n,
      sortOrder: maxOrder + 1,
      createdAt: Date.now()
    });
    setName("");
  }

  async function remove(id?: string) {
    if (id == null) return;
    const area = areas?.find((item) => item.id === id);
    onRequestConfirm({
      title: "Bereich löschen?",
      message: `${area?.name ?? "Dieser Bereich"} inklusive aller Übungen und Einträge wirklich löschen?`,
      confirmLabel: "Bereich löschen",
      onConfirm: async () => {
        const exercises = await db.strengthExercises
          .where("areaId")
          .equals(id)
          .toArray();
        for (const ex of exercises) {
          if (ex.id != null) {
            await db.strengthSets.where("exerciseId").equals(ex.id).delete();
          }
        }
        await db.strengthExercises.where("areaId").equals(id).delete();
        await db.strengthAreas.delete(id);
      }
    });
  }

  async function reorder(ordered: StrengthArea[]) {
    await Promise.all(
      ordered.map((a, i) =>
        a.id != null ? db.strengthAreas.update(a.id, { sortOrder: i }) : null
      )
    );
  }

  async function seedDefaults() {
    const now = Date.now();
    await db.strengthAreas.bulkAdd(
      DEFAULT_STRENGTH_AREAS.map((n, i) => ({
        name: n,
        sortOrder: i,
        createdAt: now + i
      }))
    );
  }

  return (
    <div>
      <section className="card collapsible-form">
        <button
          type="button"
          className="form-toggle"
          aria-expanded={formOpen}
          aria-label="Neuen Bereich anlegen"
          onClick={() => {
            const open = !formOpen;
            setFormOpen(open);
          }}
        >
          <span>{formOpen ? "Neuer Bereich" : "Neuen Bereich anlegen"}</span>
          <span aria-hidden="true">{formOpen ? "−" : "+"}</span>
        </button>
        {formOpen && (
          <form className="form" onSubmit={add}>
            <input
              type="text"
              aria-label="Neuer Bereich"
              value={name}
              placeholder="z.B. Brust"
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="primary">
              Bereich anlegen
            </button>
          </form>
        )}
      </section>

      {areas && areas.length === 0 && (
        <div className="card empty-actions">
          <p className="empty">Noch keine Bereiche angelegt.</p>
          <button type="button" className="primary" onClick={seedDefaults}>
            Standard-Bereiche hinzufügen
          </button>
        </div>
      )}

      <SortableList
        items={areas ?? []}
        onReorder={reorder}
        renderItem={(a) => (
          <>
            <button
              className="list-main"
              onClick={() => a.id != null && onOpen(a.id, a.name)}
            >
              <span>{a.name}</span>
              <span className="chevron">›</span>
            </button>
            <button className="del" onClick={() => remove(a.id)}>
              ✕
            </button>
            <button
              type="button"
              className="edit"
              aria-label={`${a.name} bearbeiten`}
              title="Bereich bearbeiten"
              onClick={() =>
                a.id != null &&
                onRequestEdit({
                  title: "Bereich bearbeiten",
                  label: "Bereichsname",
                  value: a.name,
                  onSave: async (name) => {
                    await db.strengthAreas.update(a.id!, { name });
                  }
                })
              }
            >
              ✎
            </button>
          </>
        )}
      />
    </div>
  );
}

function StrengthExercisesView({
  areaId,
  onRequestConfirm,
  onRequestEdit,
  onOpen
}: {
  areaId: string;
  onRequestConfirm: (request: ConfirmRequest) => void;
  onRequestEdit: (request: EditNameRequest) => void;
  onOpen: (exerciseId: string, exerciseName: string) => void;
}) {
  const [name, setName] = useState("");
  const [formOpen, setFormOpen] = useState(true);

  const exercises = useLiveQuery(
    () =>
      db.strengthExercises
        .where("areaId")
        .equals(areaId)
        .sortBy("sortOrder"),
    [areaId]
  );

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return;
    const maxOrder = (exercises ?? []).reduce(
      (m, ex) => Math.max(m, ex.sortOrder),
      -1
    );
    await db.strengthExercises.add({
      areaId,
      name: n,
      sortOrder: maxOrder + 1,
      createdAt: Date.now()
    });
    setName("");
  }

  async function remove(id?: string) {
    if (id == null) return;
    const exercise = exercises?.find((item) => item.id === id);
    onRequestConfirm({
      title: "Übung löschen?",
      message: `${exercise?.name ?? "Diese Übung"} inklusive aller Einträge wirklich löschen?`,
      confirmLabel: "Übung löschen",
      onConfirm: async () => {
        await db.strengthSets.where("exerciseId").equals(id).delete();
        await db.strengthExercises.delete(id);
      }
    });
  }

  async function reorder(ordered: StrengthExercise[]) {
    await Promise.all(
      ordered.map((ex, i) =>
        ex.id != null
          ? db.strengthExercises.update(ex.id, { sortOrder: i })
          : null
      )
    );
  }

  return (
    <div>
      <section className="card collapsible-form">
        <button
          type="button"
          className="form-toggle"
          aria-expanded={formOpen}
          aria-label="Neue Übung anlegen"
          onClick={() => {
            const open = !formOpen;
            setFormOpen(open);
          }}
        >
          <span>{formOpen ? "Neue Übung" : "Neue Übung anlegen"}</span>
          <span aria-hidden="true">{formOpen ? "−" : "+"}</span>
        </button>
        {formOpen && (
          <form className="form" onSubmit={add}>
            <input
              type="text"
              aria-label="Neue Übung"
              value={name}
              placeholder="z.B. Bankdrücken"
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" className="primary">
              Übung anlegen
            </button>
          </form>
        )}
      </section>

      {exercises && exercises.length === 0 && (
        <p className="empty">Noch keine Übungen in diesem Bereich.</p>
      )}

      <SortableList
        items={exercises ?? []}
        onReorder={reorder}
        renderItem={(ex) => (
          <>
            <button
              className="list-main"
              onClick={() => ex.id != null && onOpen(ex.id, ex.name)}
            >
              <span>{ex.name}</span>
              <span className="chevron">›</span>
            </button>
            <button className="del" onClick={() => remove(ex.id)}>
              ✕
            </button>
            <button
              type="button"
              className="edit"
              aria-label={`${ex.name} bearbeiten`}
              title="Übung bearbeiten"
              onClick={() =>
                ex.id != null &&
                onRequestEdit({
                  title: "Übung bearbeiten",
                  label: "Übungsname",
                  value: ex.name,
                  onSave: async (name) => {
                    await db.strengthExercises.update(ex.id!, { name });
                  }
                })
              }
            >
              ✎
            </button>
          </>
        )}
      />
    </div>
  );
}

function StrengthExerciseView({
  exerciseId
}: {
  exerciseId: string;
}) {
  const [formOpen, setFormOpen] = useState(true);
  const [performanceType, setPerformanceType] = useState<"reps" | "time">(
    "reps"
  );
  const [reps, setReps] = useState("");
  const [weightType, setWeightType] = useState<"bodyweight" | "added">(
    "added"
  );
  const [weightKg, setWeightKg] = useState("");
  const [date, setDate] = useState(today());
  // Hat Kim das Datum bewusst geändert? Sonst folgt es immer dem heutigen Tag.
  const dateChosenRef = useRef(false);
  const [isPr, setIsPr] = useState(false);
  const [notes, setNotes] = useState("");
  const [editingSet, setEditingSet] = useState<StrengthSet | null>(null);

  const sets = useLiveQuery(
    () => db.strengthSets.where("exerciseId").equals(exerciseId).toArray(),
    [exerciseId]
  );

  const {
    deletedItem,
    remove: removeSet,
    undo
  } = useUndoDelete<StrengthSet>(
    async (set) => {
      if (set.id != null) await db.strengthSets.delete(set.id);
    },
    async (set) => {
      await db.strengthSets.add(set);
    }
  );

  const sorted = useMemo(
    () => [...(sets ?? [])].sort((a, b) => b.createdAt - a.createdAt),
    [sets]
  );

  const lastSet = sorted[0];

  // Eingaben mit den Werten des letzten Trainings vorbelegen.
  useEffect(() => {
    if (lastSet) {
      setPerformanceType(lastSet.performanceType ?? "reps");
      setReps(String(lastSet.reps));
      // Die PR-Markierung wird bewusst nicht übernommen: Jeder Satz startet ohne PR.
      if (lastSet.weightKg === "bodyweight") {
        setWeightType("bodyweight");
        setWeightKg("");
      } else {
        setWeightType("added");
        setWeightKg(String(lastSet.weightKg));
      }
    }
  }, [lastSet?.id]);

  // Datum auf heute halten, z. B. wenn die App über Nacht offen war.
  useEffect(() => {
    function refreshDate() {
      if (document.visibilityState !== "visible") return;
      if (editingSet || dateChosenRef.current) return;
      const t = today();
      setDate((current) => (current === t ? current : t));
    }
    refreshDate();
    document.addEventListener("visibilitychange", refreshDate);
    window.addEventListener("focus", refreshDate);
    return () => {
      document.removeEventListener("visibilitychange", refreshDate);
      window.removeEventListener("focus", refreshDate);
    };
  }, [editingSet]);

  function resetDate() {
    dateChosenRef.current = false;
    setDate(today());
  }

  const grouped = useMemo(() => groupByDate(sorted), [sorted]);

  function edit(set: StrengthSet) {
    setFormOpen(true);
    setEditingSet(set);
    setPerformanceType(set.performanceType ?? "reps");
    setReps(String(set.reps));
    setDate(set.date);
    setIsPr(set.isPr ?? false);
    setNotes(set.notes ?? "");
    if (set.weightKg === "bodyweight") {
      setWeightType("bodyweight");
      setWeightKg("");
    } else {
      setWeightType("added");
      setWeightKg(String(set.weightKg));
    }
  }

  function cancelEdit() {
    setEditingSet(null);
    resetDate();
    setIsPr(false);
    setNotes("");
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const performanceValue = reps.trim();
    if (
      performanceValue === "" ||
      (performanceType === "reps" && !/^\d+(?:[.,]\d+)?$/.test(performanceValue)) ||
      (weightType === "added" && weightKg === "")
    )
      return;
    const values = {
      exerciseId,
      date,
      reps:
        performanceType === "reps"
          ? Number(performanceValue.replace(",", "."))
          : performanceValue,
      performanceType,
      weightKg:
        weightType === "bodyweight"
          ? "bodyweight"
          : Number(weightKg.replace(",", ".")),
      isPr,
      notes: notes.trim() || undefined,
      createdAt: editingSet?.createdAt ?? Date.now()
    } satisfies Omit<StrengthSet, "id">;
    if (editingSet?.id != null) {
      await db.strengthSets.update(editingSet.id, values);
      setEditingSet(null);
      resetDate();
    } else {
      await db.strengthSets.add(values);
    }
    setIsPr(false);
    setNotes("");
  }

  return (
    <div>
      <section className="card collapsible-form">
        <button
          type="button"
          className="form-toggle"
          aria-expanded={formOpen}
          aria-label={
            editingSet ? "Satz bearbeiten" : "Wiederholungen eintragen"
          }
          onClick={() => setFormOpen((open) => !open)}
        >
          {!formOpen && <span>Wiederholungen eintragen</span>}
          <span aria-hidden="true">{formOpen ? "−" : "+"}</span>
        </button>
        {formOpen && (
          <form className="form" onSubmit={add}>
            <div className="row">
              <label>
                Art
                <span className="select-wrap">
                  <select
                    value={performanceType}
                    onChange={(e) =>
                      setPerformanceType(e.target.value as "reps" | "time")
                    }
                  >
                    <option value="reps">Wiederholungen</option>
                    <option value="time">Zeit</option>
                  </select>
                </span>
                <input
                  type={performanceType === "reps" ? "number" : "text"}
                  inputMode={performanceType === "reps" ? "numeric" : "text"}
                  aria-label={performanceType === "reps" ? "Anzahl" : "Zeit"}
                  value={reps}
                  placeholder={
                    performanceType === "time" ? "z. B. 30 Sekunden" : undefined
                  }
                  onChange={(e) => setReps(e.target.value)}
                />
              </label>
              <label>
                Gewicht
                <span className="select-wrap">
                  <select
                    value={weightType}
                    onChange={(e) =>
                      setWeightType(e.target.value as "bodyweight" | "added")
                    }
                  >
                    <option value="bodyweight">Körpergewicht</option>
                    <option value="added">Zusatzgewicht</option>
                  </select>
                </span>
                {weightType === "added" && (
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    value={weightKg}
                    placeholder="z. B. 20"
                    onChange={(e) => setWeightKg(e.target.value)}
                  />
                )}
              </label>
            </div>
            <label>
              Datum
              <DatePicker
                value={date}
                onChange={(next) => {
                  // Nur ein anderer Tag als heute gilt als bewusste Wahl.
                  dateChosenRef.current = !editingSet && next !== today();
                  setDate(next);
                }}
              />
            </label>
            <label>
              <span className="checkbox-label">
                <input
                  type="checkbox"
                  checked={isPr}
                  onChange={(e) => setIsPr(e.target.checked)}
                />
                Als PR markieren
              </span>
            </label>
            <label>
              Zusatz
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <div className="form-actions">
              <button type="submit" className="primary">
                {editingSet ? "Änderungen speichern" : "Satz speichern"}
              </button>
              {editingSet && (
                <button type="button" className="ghost" onClick={cancelEdit}>
                  Abbrechen
                </button>
              )}
            </div>
          </form>
        )}
      </section>

      {sorted.some((set) => set.isPr) && (
        <section className="card pr-summary">
          <h3>Aktueller PR</h3>
          {(() => {
            const pr = sorted.find((set) => set.isPr);
            if (!pr) return null;
            return (
              <>
                <strong>
                  {formatStrengthPerformance(pr)}
                </strong>
                <span>{formatDate(pr.date)}</span>
                {pr.notes && <span>{pr.notes}</span>}
              </>
            );
          })()}
        </section>
      )}

      <History empty="Noch keine Einträge für diese Übung.">
        {grouped.map(([d, items]) => (
          <section key={d} className="card day">
            <h3>{formatDate(d)}</h3>
            <ul>
              {(items as StrengthSet[]).map((s) => (
                <li key={s.id}>
                  <div className="entry-row">
                    <span className="entry-main">
                      {formatStrengthPerformance(s)}
                      {s.isPr && <span className="pr-badge">PR</span>}
                    </span>
                    <button className="del" onClick={() => removeSet(s)}>
                      ✕
                    </button>
                    <button
                      type="button"
                      className="edit"
                      aria-label="Satz bearbeiten"
                      title="Satz bearbeiten"
                      onClick={() => edit(s)}
                    >
                      ✎
                    </button>
                  </div>
                  {s.notes && <span className="entry-note">{s.notes}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </History>
      {deletedItem && <UndoToast onUndo={undo} />}
    </div>
  );
}

function History({
  children,
  empty
}: {
  children: React.ReactNode;
  empty: string;
}) {
  const hasContent = Array.isArray(children) ? children.length > 0 : !!children;
  return (
    <div className="history">
      <h2>Verlauf</h2>
      {hasContent ? children : <p className="empty">{empty}</p>}
    </div>
  );
}
