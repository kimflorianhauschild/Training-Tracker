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
import StrengthExerciseView from "./ExerciseView";
import RestTimer, { restTimerEnabled, setRestTimerEnabled } from "./RestTimer";
import { exampleExercise, formatRelativeDay, formatSetShort } from "./format";
import { useKeepAwake, wakeLockSupported } from "./wakeLock";
import { useBackHandler } from "./back";
import {
  ChangePasswordDialog,
  ManageAccountsDialog,
  RecoveryCodeDialog
} from "./AccountExtras";
import Tour from "./Tour";
import { TOUR_STEPS } from "./tourSteps";
import { markTourSeen, resetTours, useTours, type TourId } from "./tours";
import {
  ApiError,
  importBackup,
  login,
  logout,
  fetchAccountInfo,
  newRecoveryCode,
  register,
  resetPassword,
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
  placeholder?: string;
  saveLabel?: string;
  /** Namen, die es schon gibt (Groß-/Kleinschreibung egal): dann nicht speichern. */
  existingNames?: string[];
  onSave: (name: string) => void | Promise<void>;
};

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
  const [editMode, setEditMode] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(
    null
  );
  const [editNameRequest, setEditNameRequest] =
    useState<EditNameRequest | null>(null);
  const keepAwake = useKeepAwake(screen.name === "exercise" && !!sync.player);
  const tours = useTours(sync.player?.id ?? null);
  const [activeTour, setActiveTour] = useState<TourId | null>(null);
  const tourForScreen: TourId =
    screen.name === "areas" ? "start" : screen.name === "exercises" ? "area" : "exercise";
  const tourBlocked =
    !sync.player ||
    sync.needsLogin ||
    sync.recoveryCode != null ||
    accountOpen ||
    editMode ||
    confirmRequest != null ||
    editNameRequest != null;

  // Einführungs-Tour: beim ersten Besuch einer Seite einmal zeigen (pro Konto gemerkt).
  // Kurz warten, bis die Listen geladen sind und nichts anderes offen ist.
  useEffect(() => {
    if (activeTour || tourBlocked || !tours.ready || tours.seen.has(tourForScreen)) return;
    const timer = window.setTimeout(() => setActiveTour(tourForScreen), 700);
    return () => window.clearTimeout(timer);
  }, [activeTour, tourBlocked, tours, tourForScreen, screens.length]);

  function finishTour() {
    if (activeTour) markTourSeen(activeTour);
    setActiveTour(null);
  }

  function replayTutorial() {
    resetTours();
    setAccountOpen(false);
    setEditMode(false);
    setScreens([{ name: "areas" }]);
  }

  // Zuletzt offene Seite merken, damit die App nach dem Neustart dort weitermacht.
  useEffect(() => {
    saveScreens(screens);
  }, [screens]);

  useEffect(() => {
    startAutoSync();
  }, []);

  // Beim Seitenwechsel den Bearbeiten-Modus verlassen und nach oben scrollen.
  useEffect(() => {
    setEditMode(false);
    window.scrollTo(0, 0);
  }, [screens.length]);

  function navigate(nextScreen: Screen) {
    setScreens((current) => [...current, nextScreen]);
  }

  function goBackScreen() {
    setScreens((current) =>
      current.length > 1 ? current.slice(0, -1) : current
    );
  }

  const title =
    screen.name === "exercises"
      ? screen.areaName
      : screen.name === "exercise"
        ? screen.exerciseName
        : "Kraftsport";
  const subtitle = screen.name === "exercise" ? screen.areaName : null;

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
      {editMode && <BackLayer onBack={() => setEditMode(false)} />}
      <header className="header">
        <div className="header-top">
          {screens.length > 1 ? (
            <button
              type="button"
              className="icon-button header-back"
              data-tour="back"
              aria-label="Zurück"
              onClick={goBackScreen}
            >
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            </button>
          ) : (
            <span className="header-spacer" />
          )}
          <div className="header-title">
            {subtitle && <span className="header-sub">{subtitle}</span>}
            <h1>{title}</h1>
          </div>
          {screen.name === "exercise" && wakeLockSupported && (
            <button
              type="button"
              className={"icon-button awake" + (keepAwake.enabled ? " on" : "")}
              data-tour="awake"
              aria-pressed={keepAwake.enabled}
              aria-label={
                keepAwake.enabled
                  ? "Bildschirm bleibt an. Antippen zum Ausschalten"
                  : "Bildschirm anlassen"
              }
              title={keepAwake.enabled ? "Bildschirm bleibt an" : "Bildschirm anlassen"}
              onClick={keepAwake.toggle}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
            </button>
          )}
          {screen.name !== "exercise" && (
            <button
              type="button"
              className={"edit-toggle" + (editMode ? " on" : "")}
              data-tour="edit"
              onClick={() => setEditMode((v) => !v)}
            >
              {editMode ? "Fertig" : "Bearbeiten"}
            </button>
          )}
          {!editMode && <AccountButton onOpen={() => setAccountOpen(true)} />}
        </div>
      </header>

      <main className="content">
        {screen.name === "areas" && (
          <StrengthAreasView
            editMode={editMode}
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
            areaName={screen.areaName}
            editMode={editMode}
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
          <StrengthExerciseView exerciseId={screen.exerciseId} />
        )}
      </main>

      <RestTimer />
      {sync.needsLogin && <LoginScreen relogin={sync.player.name} />}
      {accountOpen && (
        <AccountDialog
          onClose={() => setAccountOpen(false)}
          onReplayTutorial={replayTutorial}
        />
      )}
      {sync.recoveryCode && <RecoveryCodeDialog code={sync.recoveryCode} />}
      {activeTour && (
        <Tour key={activeTour} steps={TOUR_STEPS[activeTour]} onDone={finishTour} />
      )}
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
  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [name, setName] = useState(relogin ?? "");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "login") await login(name.trim(), password);
      else if (mode === "register") await register(setupCode, name.trim(), password);
      else await resetPassword(name.trim(), recoveryCode, password);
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
          {mode === "login"
            ? "Anmelden"
            : mode === "register"
              ? "Konto anlegen"
              : "Passwort vergessen"}
        </h2>
        {mode === "reset" && (
          <p className="modal-text">
            Gib deinen Namen und deinen Wiederherstellungscode ein und lege ein
            neues Passwort fest. Ohne Code kann dir der Verwalter der App ein
            neues Passwort geben.
          </p>
        )}
        {relogin && mode === "login" && (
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
        {mode === "reset" && (
          <label className="modal-field">
            Wiederherstellungscode
            <input
              value={recoveryCode}
              onChange={(e) => setRecoveryCode(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX"
              required
            />
          </label>
        )}
        <label className="modal-field">
          {mode === "reset" ? "Neues Passwort" : "Passwort"}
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
        {mode === "login" && (
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setMode("reset");
              setPassword("");
              setMessage(null);
            }}
          >
            Passwort vergessen?
          </button>
        )}
        <div className="modal-actions">
          {(mode !== "login" || !relogin) && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setMode(mode === "login" ? "register" : "login");
                setPassword("");
                setMessage(null);
              }}
            >
              {mode === "login" ? "Konto anlegen" : "Zur Anmeldung"}
            </button>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {busy
              ? "Bitte warten ..."
              : mode === "login"
                ? "Anmelden"
                : mode === "register"
                  ? "Anlegen"
                  : "Passwort setzen"}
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

function AccountDialog({
  onClose,
  onReplayTutorial
}: {
  onClose: () => void;
  onReplayTutorial: () => void;
}) {
  useBackHandler(true, onClose);
  const status = useSyncStatus();
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(
    null
  );
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmNewCode, setConfirmNewCode] = useState(false);
  const [sub, setSub] = useState<"password" | "manage" | null>(null);
  const [info, setInfo] = useState<{ admin: boolean; hasRecoveryCode: boolean } | null>(null);
  const [timerOn, setTimerOn] = useState(restTimerEnabled);

  // Verwalter? Code vorhanden? Offline einfach weglassen.
  useEffect(() => {
    if (status.recoveryCode) return;
    let alive = true;
    fetchAccountInfo()
      .then((i) => alive && setInfo(i))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [status.recoveryCode]);

  async function makeRecoveryCode() {
    setConfirmNewCode(false);
    setMessage(null);
    try {
      await newRecoveryCode();
    } catch (err) {
      setMessage({
        type: "error",
        text:
          err instanceof ApiError
            ? err.message
            : "Keine Verbindung zum Server. Bitte später noch einmal versuchen."
      });
    }
  }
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
          <label className="account-row switch-row account-switch">
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" /><path d="M9 2h6" /></svg>
            </span>
            <span className="row-label">Pausentimer nach jedem Satz</span>
            <input
              type="checkbox"
              role="switch"
              checked={timerOn}
              onChange={(e) => {
                setTimerOn(e.target.checked);
                setRestTimerEnabled(e.target.checked);
              }}
            />
          </label>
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
          <button type="button" className="account-row" onClick={onReplayTutorial}>
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" /><path d="M12 17h.01" /></svg>
            </span>
            <span className="row-label">Tutorial erneut ansehen</span>
          </button>
          <button type="button" className="account-row" onClick={() => setSub("password")}>
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
            </span>
            <span className="row-label">Passwort ändern</span>
          </button>
          <button
            type="button"
            className="account-row"
            disabled={!info}
            onClick={() =>
              info?.hasRecoveryCode ? setConfirmNewCode(true) : void makeRecoveryCode()
            }
          >
            <span className="row-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2" /><path d="m17 6 2 2" /><path d="m14 9 2 2" /></svg>
            </span>
            <span className="row-label">
              Wiederherstellungscode
              {info && (
                <span className={"row-hint" + (info.hasRecoveryCode ? "" : " warn")}>
                  {info.hasRecoveryCode
                    ? "Vorhanden · neuen erstellen"
                    : "Noch keiner · jetzt erstellen"}
                </span>
              )}
            </span>
          </button>
          {info?.admin && (
            <button type="button" className="account-row" onClick={() => setSub("manage")}>
              <span className="row-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M17 11.5a3 3 0 1 0 0-6" /><path d="M21.5 20a5.5 5.5 0 0 0-4-5.3" /></svg>
              </span>
              <span className="row-label">Konten verwalten</span>
            </button>
          )}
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

        {confirmNewCode && (
          <div className="account-confirm">
            <p>
              Neuen Wiederherstellungscode erstellen? Der bisherige gilt dann
              nicht mehr.
            </p>
            <div className="account-confirm-actions">
              <button type="button" className="ghost" onClick={() => setConfirmNewCode(false)}>
                Abbrechen
              </button>
              <button type="button" className="primary" onClick={() => void makeRecoveryCode()}>
                Neuen Code
              </button>
            </div>
          </div>
        )}

        {sub === "password" && <ChangePasswordDialog onClose={() => setSub(null)} />}
        {sub === "manage" && <ManageAccountsDialog onClose={() => setSub(null)} />}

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
  const normalize = (n: string) => n.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-DE");
  const duplicate =
    trimmedValue.length > 0 &&
    normalize(trimmedValue) !== normalize(request.value) &&
    (request.existingNames ?? []).some((n) => normalize(n) === normalize(trimmedValue));
  const canSave = trimmedValue.length > 0 && trimmedValue !== request.value && !duplicate;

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
            placeholder={request.placeholder}
            autoFocus
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {duplicate && (
          <p className="modal-alert warning">„{trimmedValue}“ gibt es hier schon.</p>
        )}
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
            {busy ? "Wird gespeichert ..." : request.saveLabel ?? "Speichern"}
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
  const tone = problem
    ? "error"
    : status.syncing
      ? "busy"
      : pending > 0 || status.offline
        ? "warn"
        : "ok";
  const label = problem
    ? "Sync-Fehler"
    : pending > 0
      ? status.offline
        ? `Offline · ${pending}`
        : `Lädt hoch · ${pending}`
      : status.offline
        ? "Offline"
        : status.player?.name ?? "Konto";
  const initial = (status.player?.name ?? "").trim().charAt(0).toUpperCase() || "?";
  // Nur Anfangsbuchstabe und Status-Punkt, damit auch lange Namen keinen Platz kosten.
  // Der volle Name und Details stehen im Konto-Fenster.
  return (
    <button
      type="button"
      className={"account tone-" + tone}
      data-tour="account"
      onClick={onOpen}
      aria-label={`Konto und Abgleich: ${label}`}
      title={label}
    >
      <span className="account-initial" aria-hidden="true">
        {initial}
      </span>
      {pending > 0 && (
        <span className="account-count" aria-hidden="true">
          {pending > 99 ? "99+" : pending}
        </span>
      )}
      <span className="account-dot" aria-hidden="true" />
    </button>
  );
}

function SortableList<T extends { id?: string }>({
  items,
  editing,
  onReorder,
  renderItem
}: {
  items: T[];
  editing: boolean;
  onReorder: (ordered: T[]) => void;
  renderItem: (item: T) => React.ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 120, tolerance: 6 }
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

  if (!editing) {
    return (
      <div className="list">
        {items.map((item) => (
          <div key={item.id} className="list-item">
            {renderItem(item)}
          </div>
        ))}
      </div>
    );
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
    <div ref={setNodeRef} style={style} className="list-item editing">
      <button
        type="button"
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

/** Zeile im Bearbeiten-Modus: Name, Umbenennen, Löschen. */
function EditRowActions({
  name,
  onRename,
  onDelete
}: {
  name: string;
  onRename: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <span className="edit-row-name">{name}</span>
      <button
        type="button"
        className="row-action rename"
        aria-label={`${name} umbenennen`}
        onClick={onRename}
      >
        ✎
      </button>
      <button
        type="button"
        className="row-action delete"
        aria-label={`${name} löschen`}
        onClick={onDelete}
      >
        ✕
      </button>
    </>
  );
}

/** Schwebender Knopf unten rechts zum Anlegen. */
function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="fab" data-tour="add" onClick={onClick}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
      {label}
    </button>
  );
}

/** Letzter Satz je Übung, für „zuletzt …“ in den Listen. */
function useLastSets(exerciseIds: string[] | undefined) {
  return useLiveQuery(async () => {
    const map = new Map<string, StrengthSet>();
    if (!exerciseIds || exerciseIds.length === 0) return map;
    const sets = await db.strengthSets.where("exerciseId").anyOf(exerciseIds).toArray();
    for (const s of sets) {
      const prev = map.get(s.exerciseId);
      if (!prev || s.date > prev.date || (s.date === prev.date && s.createdAt > prev.createdAt)) {
        map.set(s.exerciseId, s);
      }
    }
    return map;
  }, [exerciseIds?.join(",")]);
}

function StrengthAreasView({
  editMode,
  onRequestConfirm,
  onRequestEdit,
  onOpen
}: {
  editMode: boolean;
  onRequestConfirm: (request: ConfirmRequest) => void;
  onRequestEdit: (request: EditNameRequest) => void;
  onOpen: (areaId: string, areaName: string) => void;
}) {
  const areas = useLiveQuery(
    () => db.strengthAreas.orderBy("sortOrder").toArray(),
    []
  );
  const exercises = useLiveQuery(() => db.strengthExercises.toArray(), []);
  const lastSets = useLastSets(exercises?.map((e) => e.id as string));

  // Letztes Training je Bereich (über alle Übungen des Bereichs).
  const lastByArea = useMemo(() => {
    const map = new Map<string, string>();
    for (const ex of exercises ?? []) {
      const s = ex.id ? lastSets?.get(ex.id) : undefined;
      if (!s) continue;
      const prev = map.get(ex.areaId);
      if (!prev || s.date > prev) map.set(ex.areaId, s.date);
    }
    return map;
  }, [exercises, lastSets]);

  function add() {
    onRequestEdit({
      title: "Neuer Bereich",
      label: "Name",
      existingNames: (areas ?? []).map((x) => x.name),
      value: "",
      placeholder: "z. B. Brust",
      saveLabel: "Anlegen",
      onSave: async (n) => {
        const maxOrder = (areas ?? []).reduce(
          (m, a) => Math.max(m, a.sortOrder),
          -1
        );
        await db.strengthAreas.add({
          name: n,
          sortOrder: maxOrder + 1,
          createdAt: Date.now()
        });
      }
    });
  }

  async function remove(id?: string) {
    if (id == null) return;
    const area = areas?.find((item) => item.id === id);
    onRequestConfirm({
      title: "Bereich löschen?",
      message: `${area?.name ?? "Dieser Bereich"} inklusive aller Übungen und Einträge wirklich löschen?`,
      confirmLabel: "Bereich löschen",
      onConfirm: async () => {
        const exs = await db.strengthExercises
          .where("areaId")
          .equals(id)
          .toArray();
        for (const ex of exs) {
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
    <div className="list-screen">
      {editMode && (
        <p className="edit-hint">Ziehen zum Sortieren, ✎ zum Umbenennen, ✕ zum Löschen.</p>
      )}
      {areas && areas.length === 0 && (
        <div className="card empty-actions">
          <p className="empty">Noch keine Bereiche angelegt.</p>
          <button
            type="button"
            className="primary"
            data-tour="seed"
            onClick={seedDefaults}
          >
            Standard-Bereiche hinzufügen
          </button>
        </div>
      )}

      <SortableList
        items={areas ?? []}
        editing={editMode}
        onReorder={reorder}
        renderItem={(a) =>
          editMode ? (
            <EditRowActions
              name={a.name}
              onRename={() =>
                a.id != null &&
                onRequestEdit({
                  title: "Bereich umbenennen",
                  label: "Bereichsname",
                  existingNames: (areas ?? []).map((x) => x.name),
                  value: a.name,
                  onSave: async (name) => {
                    await db.strengthAreas.update(a.id!, { name });
                  }
                })
              }
              onDelete={() => remove(a.id)}
            />
          ) : (
            <button
              type="button"
              className="list-main"
              onClick={() => a.id != null && onOpen(a.id, a.name)}
            >
              <span className="list-text">
                <span className="list-name">{a.name}</span>
                {a.id && lastByArea.get(a.id) && (
                  <span className="list-meta">
                    Zuletzt: {formatRelativeDay(lastByArea.get(a.id)!)}
                  </span>
                )}
              </span>
              <span className="chevron">›</span>
            </button>
          )
        }
      />
      {!editMode && <AddButton label="Neuer Bereich" onClick={add} />}
    </div>
  );
}

function StrengthExercisesView({
  areaId,
  areaName,
  editMode,
  onRequestConfirm,
  onRequestEdit,
  onOpen
}: {
  areaId: string;
  areaName: string;
  editMode: boolean;
  onRequestConfirm: (request: ConfirmRequest) => void;
  onRequestEdit: (request: EditNameRequest) => void;
  onOpen: (exerciseId: string, exerciseName: string) => void;
}) {
  const exercises = useLiveQuery(
    () =>
      db.strengthExercises
        .where("areaId")
        .equals(areaId)
        .sortBy("sortOrder"),
    [areaId]
  );
  const lastSets = useLastSets(exercises?.map((e) => e.id as string));

  function add() {
    onRequestEdit({
      title: "Neue Übung",
      label: "Name",
      existingNames: (exercises ?? []).map((x) => x.name),
      value: "",
      placeholder: (() => {
        const ex = exampleExercise(areaName);
        return ex === "Name der Übung" ? ex : `z. B. ${ex}`;
      })(),
      saveLabel: "Anlegen",
      onSave: async (n) => {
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
      }
    });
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
    <div className="list-screen">
      {editMode && (
        <p className="edit-hint">Ziehen zum Sortieren, ✎ zum Umbenennen, ✕ zum Löschen.</p>
      )}
      {exercises && exercises.length === 0 && (
        <p className="empty">Noch keine Übungen in diesem Bereich.</p>
      )}

      <SortableList
        items={exercises ?? []}
        editing={editMode}
        onReorder={reorder}
        renderItem={(ex) => {
          const last = ex.id ? lastSets?.get(ex.id) : undefined;
          return editMode ? (
            <EditRowActions
              name={ex.name}
              onRename={() =>
                ex.id != null &&
                onRequestEdit({
                  title: "Übung umbenennen",
                  label: "Übungsname",
                  existingNames: (exercises ?? []).map((x) => x.name),
                  value: ex.name,
                  onSave: async (name) => {
                    await db.strengthExercises.update(ex.id!, { name });
                  }
                })
              }
              onDelete={() => remove(ex.id)}
            />
          ) : (
            <button
              type="button"
              className="list-main"
              onClick={() => ex.id != null && onOpen(ex.id, ex.name)}
            >
              <span className="list-text">
                <span className="list-name">{ex.name}</span>
                <span className="list-meta">
                  {last
                    ? `${formatRelativeDay(last.date)} · ${formatSetShort(last)}`
                    : "Noch nicht trainiert"}
                </span>
              </span>
              <span className="chevron">›</span>
            </button>
          );
        }}
      />
      {!editMode && <AddButton label="Neue Übung" onClick={add} />}
    </div>
  );
}
