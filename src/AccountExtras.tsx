/**
 * Passwort und Wiederherstellung: Code anzeigen, Passwort ändern, Konten verwalten (Verwalter).
 */
import { useEffect, useState } from "react";
import { useBackHandler } from "./back";
import {
  adminSetPassword,
  ApiError,
  changePassword,
  dismissRecoveryCode,
  listPlayers,
  type ManagedPlayer
} from "./sync";

/** Escape schließt den Dialog (zusätzlich zur Zurück-Geste). */
function useEscape(onClose: () => void) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

const errorText = (err: unknown) =>
  err instanceof ApiError
    ? err.message
    : "Keine Verbindung zum Server. Bitte später noch einmal versuchen.";

/** Zeigt einen frisch erzeugten Wiederherstellungscode genau einmal an. */
export function RecoveryCodeDialog({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useBackHandler(true, dismissRecoveryCode);
  useEscape(dismissRecoveryCode);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className="modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recovery-title"
      >
        <h2 id="recovery-title" className="modal-title">
          Dein Wiederherstellungscode
        </h2>
        <p className="modal-text">
          Falls du dein Passwort vergisst, kannst du damit unter „Passwort
          vergessen?“ ein neues festlegen. Schreib ihn dir auf oder speichere
          ihn im Passwort-Manager. Er wird nur jetzt angezeigt.
        </p>
        <div className="recovery-code" aria-label="Wiederherstellungscode">
          {code}
        </div>
        <button type="button" className="ghost" onClick={copy}>
          {copied ? "Kopiert ✓" : "Code kopieren"}
        </button>
        <div className="modal-actions">
          <button type="button" className="primary" onClick={dismissRecoveryCode}>
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  useBackHandler(true, onClose);
  useEscape(onClose);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== repeat) {
      setMessage({ type: "error", text: "Die neuen Passwörter stimmen nicht überein." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await changePassword(current, next);
      setMessage({ type: "info", text: "Passwort geändert. Andere Geräte musst du neu anmelden." });
      setCurrent("");
      setNext("");
      setRepeat("");
    } catch (err) {
      setMessage({ type: "error", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <form
        className="modal card"
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="modal-title">Passwort ändern</h2>
        {message && <p className={"modal-alert " + message.type}>{message.text}</p>}
        <label className="modal-field">
          Aktuelles Passwort
          <input
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            required
            autoFocus
          />
        </label>
        <label className="modal-field">
          Neues Passwort
          <input
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
            minLength={4}
            maxLength={64}
            required
          />
        </label>
        <label className="modal-field">
          Neues Passwort wiederholen
          <input
            type="password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            autoComplete="new-password"
            minLength={4}
            maxLength={64}
            required
          />
        </label>
        <div className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>
            Schließen
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Bitte warten ..." : "Ändern"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Nur für den Verwalter: Für ein anderes Konto ein neues Passwort festlegen. */
export function ManageAccountsDialog({ onClose }: { onClose: () => void }) {
  useBackHandler(true, onClose);
  useEscape(onClose);
  const others = (list: ManagedPlayer[]) => list.filter((p) => !p.me);
  const [players, setPlayers] = useState<ManagedPlayer[] | null>(null);
  const [selected, setSelected] = useState<ManagedPlayer | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: string; text: string } | null>(null);

  useEffect(() => {
    listPlayers()
      .then(setPlayers)
      .catch((err) => setMessage({ type: "error", text: errorText(err) }));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setBusy(true);
    setMessage(null);
    try {
      await adminSetPassword(selected.id, password);
      setMessage({
        type: "info",
        text: `Neues Passwort für ${selected.name} gesetzt. Gib es ${selected.name} weiter; ändern geht danach im Konto-Fenster unter „Passwort ändern“.`
      });
      setSelected(null);
      setPassword("");
    } catch (err) {
      setMessage({ type: "error", text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="manage-title" className="modal-title">
          Konten verwalten
        </h2>
        <p className="modal-text">
          Hat jemand Passwort und Wiederherstellungscode vergessen, kannst du
          hier ein neues Passwort festlegen. Die Trainingsdaten bleiben
          erhalten.
        </p>
        {message && <p className={"modal-alert " + message.type}>{message.text}</p>}
        {!players && !message && <p className="modal-text">Lädt ...</p>}
        {players && others(players).length === 0 && (
          <p className="modal-text">
            Außer dir gibt es noch keine Konten. Sobald jemand ein Konto
            anlegt, erscheint es hier.
          </p>
        )}
        {players && others(players).length > 0 && (
          <div className="account-menu">
            {others(players).map((p) => (
              <button
                key={p.id}
                type="button"
                className={"account-row" + (selected?.id === p.id ? " selected" : "")}
                onClick={() => {
                  setSelected(p);
                  setPassword("");
                  setMessage(null);
                }}
              >
                <span className="row-label">
                  {p.name}
                  {!p.hasRecoveryCode && (
                    <span className="row-hint">kein Wiederherstellungscode</span>
                  )}
                </span>
              </button>
            ))}
          </div>
        )}
        {selected && (
          <form className="modal-subform" onSubmit={submit}>
            <label className="modal-field">
              Neues Passwort für {selected.name}
              <input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="off"
                minLength={4}
                maxLength={64}
                required
                autoFocus
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="ghost" onClick={() => setSelected(null)}>
                Abbrechen
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? "Bitte warten ..." : "Passwort setzen"}
              </button>
            </div>
          </form>
        )}
        {!selected && (
          <div className="modal-actions">
            <button type="button" className="ghost" onClick={onClose}>
              Schließen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
