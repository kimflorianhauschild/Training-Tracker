import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import DatePicker from "./DatePicker";
import { useBackHandler } from "./back";
import { db, type StrengthSet } from "./db";
import {
  formatDate,
  formatSetShort,
  formatShortDate,
  formatStrengthPerformance,
  groupByDate,
  numberToInput,
  parseNumber,
  today
} from "./format";
import { startRestTimer } from "./RestTimer";

type PerformanceType = "reps" | "time";
type WeightType = "bodyweight" | "added";

// ---------- kleine Bausteine ----------

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? "active" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  label,
  value,
  onChange,
  step,
  inputMode,
  minusText,
  plusText
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step: number;
  inputMode: "numeric" | "decimal";
  minusText: string;
  plusText: string;
}) {
  function bump(dir: 1 | -1) {
    const current = parseNumber(value) ?? 0;
    const next = Math.max(0, current + dir * step);
    onChange(numberToInput(next));
  }
  return (
    <div className="stepper-field">
      <span className="field-label">{label}</span>
      <div className="stepper">
        <button
          type="button"
          aria-label={`${label}: ${minusText}`}
          className={minusText.length === 1 ? "big" : undefined}
          onClick={() => bump(-1)}
        >
          {minusText}
        </button>
        <input
          type="text"
          inputMode={inputMode}
          aria-label={label}
          value={value}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          aria-label={`${label}: ${plusText}`}
          className={plusText.length === 1 ? "big" : undefined}
          onClick={() => bump(1)}
        >
          {plusText}
        </button>
      </div>
    </div>
  );
}

function Switch({
  label,
  checked,
  onChange
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="switch-row">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

/** Eingaben für Leistung und Gewicht, gemeinsam für „Neuer Satz“ und „Satz bearbeiten“. */
function PerformanceInputs({
  performanceType,
  setPerformanceType,
  reps,
  setReps,
  weightType,
  setWeightType,
  weightKg,
  setWeightKg
}: {
  performanceType: PerformanceType;
  setPerformanceType: (v: PerformanceType) => void;
  reps: string;
  setReps: (v: string) => void;
  weightType: WeightType;
  setWeightType: (v: WeightType) => void;
  weightKg: string;
  setWeightKg: (v: string) => void;
}) {
  return (
    <>
      <div className="segmented-row" data-tour="kind">
        <Segmented
          label="Art"
          value={performanceType}
          onChange={setPerformanceType}
          options={[
            { value: "reps", label: "Wdh." },
            { value: "time", label: "Zeit" }
          ]}
        />
        <Segmented
          label="Gewicht"
          value={weightType}
          onChange={setWeightType}
          options={[
            { value: "bodyweight", label: "KG" },
            { value: "added", label: "+ Gewicht" }
          ]}
        />
      </div>
      <div data-tour="values" className="tour-group">
      {performanceType === "reps" ? (
        <Stepper
          label="Wiederholungen"
          value={reps}
          onChange={setReps}
          step={1}
          inputMode="numeric"
          minusText="−"
          plusText="+"
        />
      ) : (
        <label className="stepper-field">
          <span className="field-label">Zeit</span>
          <input
            className="time-input"
            type="text"
            value={reps}
            placeholder="z. B. 30 Sekunden"
            onChange={(e) => setReps(e.target.value)}
          />
        </label>
      )}
      {weightType === "added" && (
        <Stepper
          label="Zusatzgewicht (kg)"
          value={weightKg}
          onChange={setWeightKg}
          step={2.5}
          inputMode="decimal"
          minusText="−2,5"
          plusText="+2,5"
        />
      )}
      </div>
    </>
  );
}

/** Prüft die Eingaben und baut die Werte eines Satzes. null = unvollständig. */
function buildValues(input: {
  performanceType: PerformanceType;
  reps: string;
  weightType: WeightType;
  weightKg: string;
}): Pick<StrengthSet, "reps" | "performanceType" | "weightKg"> | null {
  const perf = input.reps.trim();
  if (perf === "") return null;
  let reps: number | string = perf;
  if (input.performanceType === "reps") {
    const n = parseNumber(perf);
    if (n == null || n < 0) return null;
    reps = n;
  }
  let weightKg: number | "bodyweight" = "bodyweight";
  if (input.weightType === "added") {
    const w = parseNumber(input.weightKg);
    if (w == null) return null;
    weightKg = w;
  }
  return { reps, performanceType: input.performanceType, weightKg };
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

// ---------- Übungsseite ----------

export default function StrengthExerciseView({
  exerciseId
}: {
  exerciseId: string;
}) {
  const [performanceType, setPerformanceType] = useState<PerformanceType>("reps");
  const [reps, setReps] = useState("");
  const [weightType, setWeightType] = useState<WeightType>("added");
  const [weightKg, setWeightKg] = useState("");
  const [date, setDate] = useState(today());
  // Hat Kim das Datum bewusst geändert? Sonst folgt es immer dem heutigen Tag.
  const dateChosenRef = useRef(false);
  const [isPr, setIsPr] = useState(false);
  const [notes, setNotes] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [editingSet, setEditingSet] = useState<StrengthSet | null>(null);
  const [todayIso, setTodayIso] = useState(today());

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

  // Eingaben mit den Werten des letzten Satzes vorbelegen.
  // Die PR-Markierung wird bewusst nicht übernommen: Jeder Satz startet ohne PR.
  useEffect(() => {
    if (lastSet) {
      setPerformanceType(lastSet.performanceType ?? "reps");
      setReps(
        typeof lastSet.reps === "number" ? numberToInput(lastSet.reps) : String(lastSet.reps)
      );
      if (lastSet.weightKg === "bodyweight") {
        setWeightType("bodyweight");
        setWeightKg("");
      } else {
        setWeightType("added");
        setWeightKg(numberToInput(lastSet.weightKg));
      }
    }
  }, [lastSet?.id]);

  // Datum auf heute halten, z. B. wenn die App über Nacht offen war.
  useEffect(() => {
    function refreshDate() {
      if (document.visibilityState !== "visible") return;
      const t = today();
      setTodayIso(t);
      if (dateChosenRef.current) return;
      setDate((current) => (current === t ? current : t));
    }
    refreshDate();
    document.addEventListener("visibilitychange", refreshDate);
    window.addEventListener("focus", refreshDate);
    return () => {
      document.removeEventListener("visibilitychange", refreshDate);
      window.removeEventListener("focus", refreshDate);
    };
  }, []);

  const grouped = useMemo(() => groupByDate(sorted), [sorted]);
  const todaySets = useMemo(
    () => sorted.filter((s) => s.date === todayIso).reverse(),
    [sorted, todayIso]
  );
  const lastDay = grouped.find(([d]) => d < todayIso);
  const currentPr = sorted.find((s) => s.isPr);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const values = buildValues({ performanceType, reps, weightType, weightKg });
    if (!values) return;
    await db.strengthSets.add({
      exerciseId,
      date,
      ...values,
      isPr,
      notes: notes.trim() || undefined,
      createdAt: Date.now()
    });
    const count = sorted.filter((s) => s.date === date).length + 1;
    setIsPr(false);
    setNotes("");
    setMoreOpen(false);
    startRestTimer(`Pause nach Satz ${count}`);
  }

  const moreSummary = [
    date === todayIso ? "Heute" : formatShortDate(date),
    isPr ? "PR" : "kein PR",
    notes.trim() ? `„${notes.trim()}“` : "keine Notiz"
  ].join(" · ");

  return (
    <div>
      {currentPr && (
        <button
          type="button"
          className="pr-hero"
          onClick={() => setEditingSet(currentPr)}
          aria-label={`Aktueller PR: ${formatStrengthPerformance(currentPr)} am ${formatDate(currentPr.date)}`}
        >
          <span className="pr-hero-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M17 5h3v2a4 4 0 0 1-3 3.9M7 5H4v2a4 4 0 0 0 3 3.9" /></svg>
          </span>
          <span className="pr-hero-text">
            <span className="pr-hero-label">Aktueller PR</span>
            <span className="pr-hero-value">{formatSetShort(currentPr)}</span>
          </span>
          <span className="pr-hero-date">
            {formatShortDate(currentPr.date)}
            {currentPr.notes && <span>{currentPr.notes}</span>}
          </span>
        </button>
      )}
      <form className="card set-form" onSubmit={add}>
        <PerformanceInputs
          performanceType={performanceType}
          setPerformanceType={setPerformanceType}
          reps={reps}
          setReps={setReps}
          weightType={weightType}
          setWeightType={setWeightType}
          weightKg={weightKg}
          setWeightKg={setWeightKg}
        />
        <button
          type="button"
          className="more-toggle"
          data-tour="more"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((o) => !o)}
        >
          <span>{moreSummary}</span>
          <span className={"more-chevron" + (moreOpen ? " open" : "")} aria-hidden="true">
            ›
          </span>
        </button>
        {moreOpen && (
          <div className="more-fields">
            <label className="stepper-field">
              <span className="field-label">Datum</span>
              <DatePicker
                value={date}
                onChange={(next) => {
                  // Nur ein anderer Tag als heute gilt als bewusste Wahl.
                  dateChosenRef.current = next !== today();
                  setDate(next);
                }}
              />
            </label>
            <Switch label="Persönlicher Rekord (PR)" checked={isPr} onChange={setIsPr} />
            <label className="stepper-field">
              <span className="field-label">Notiz</span>
              <input
                type="text"
                value={notes}
                placeholder="z. B. Aufwärmsatz"
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
        )}
        <button type="submit" className="primary save-set" data-tour="save">
          Satz speichern
        </button>
      </form>

      <section className="card today-card" data-tour="today">
        <div className="today-head">
          <h2>Heute</h2>
          <span>
            {todaySets.length === 0
              ? "noch kein Satz"
              : `${todaySets.length} ${todaySets.length === 1 ? "Satz" : "Sätze"}`}
          </span>
        </div>
        {todaySets.length > 0 && (
          <div className="chips">
            {todaySets.map((s) => (
              <button
                key={s.id}
                type="button"
                className="chip"
                onClick={() => setEditingSet(s)}
                aria-label={`${formatStrengthPerformance(s)} bearbeiten`}
              >
                {formatSetShort(s)}
                {s.isPr && <span className="pr-badge">PR</span>}
              </button>
            ))}
          </div>
        )}
        {lastDay && (
          <div className="last-time">
            <h3>
              Letztes Mal <span>{formatShortDate(lastDay[0])}</span>
            </h3>
            <ol>
              {[...lastDay[1]].reverse().map((s, i) => (
                <li key={s.id}>
                  <span className="last-num">{i + 1}</span>
                  <span className="last-set">
                    {formatSetShort(s)}
                    {s.isPr && <span className="pr-badge">PR</span>}
                  </span>
                  {s.notes && <span className="last-note">{s.notes}</span>}
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      <div className="history" data-tour="history">
        <h2>Verlauf</h2>
        {grouped.length === 0 ? (
          <p className="empty">Noch keine Einträge für diese Übung.</p>
        ) : (
          grouped.map(([d, items]) => (
            <section key={d} className="card day">
              <h3>{formatDate(d)}</h3>
              <ul>
                {items.map((s) => (
                  <li key={s.id} className={s.isPr ? "is-pr" : undefined}>
                    <button
                      type="button"
                      className="entry-button"
                      onClick={() => setEditingSet(s)}
                    >
                      <span className="entry-main">
                        {formatStrengthPerformance(s)}
                        {s.isPr && <span className="pr-badge">PR</span>}
                        {s.notes && <span className="entry-note">{s.notes}</span>}
                      </span>
                      <span className="chevron" aria-hidden="true">
                        ›
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      {editingSet && (
        <SetSheet
          set={editingSet}
          onClose={() => setEditingSet(null)}
          onDelete={(s) => {
            setEditingSet(null);
            void removeSet(s);
          }}
        />
      )}
      {deletedItem && (
        <div className="undo-toast" role="status">
          <span>Satz gelöscht</span>
          <button type="button" onClick={() => void undo()}>
            Rückgängig
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- Satz bearbeiten (Fenster von unten) ----------

function SetSheet({
  set,
  onClose,
  onDelete
}: {
  set: StrengthSet;
  onClose: () => void;
  onDelete: (set: StrengthSet) => void;
}) {
  useBackHandler(true, onClose);
  const [performanceType, setPerformanceType] = useState<PerformanceType>(
    set.performanceType ?? "reps"
  );
  const [reps, setReps] = useState(
    typeof set.reps === "number" ? numberToInput(set.reps) : String(set.reps)
  );
  const [weightType, setWeightType] = useState<WeightType>(
    set.weightKg === "bodyweight" ? "bodyweight" : "added"
  );
  const [weightKg, setWeightKg] = useState(
    set.weightKg === "bodyweight" ? "" : numberToInput(set.weightKg)
  );
  const [date, setDate] = useState(set.date);
  const [isPr, setIsPr] = useState(set.isPr ?? false);
  const [notes, setNotes] = useState(set.notes ?? "");
  const [busy, setBusy] = useState(false);

  const values = buildValues({ performanceType, reps, weightType, weightKg });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!values || set.id == null) return;
    setBusy(true);
    await db.strengthSets.update(set.id, {
      ...values,
      date,
      isPr,
      notes: notes.trim() || undefined
    });
    onClose();
  }

  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <form
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id="sheet-title">Satz bearbeiten</h2>
          <button type="button" className="icon-button" aria-label="Schließen" onClick={onClose}>
            ✕
          </button>
        </div>
        <PerformanceInputs
          performanceType={performanceType}
          setPerformanceType={setPerformanceType}
          reps={reps}
          setReps={setReps}
          weightType={weightType}
          setWeightType={setWeightType}
          weightKg={weightKg}
          setWeightKg={setWeightKg}
        />
        <label className="stepper-field">
          <span className="field-label">Datum</span>
          <DatePicker value={date} onChange={setDate} />
        </label>
        <Switch label="Persönlicher Rekord (PR)" checked={isPr} onChange={setIsPr} />
        <label className="stepper-field">
          <span className="field-label">Notiz</span>
          <input
            type="text"
            value={notes}
            placeholder="z. B. Aufwärmsatz"
            onChange={(e) => setNotes(e.target.value)}
          />
        </label>
        <button type="submit" className="primary save-set" disabled={!values || busy}>
          Änderungen speichern
        </button>
        <button type="button" className="delete-set" onClick={() => onDelete(set)}>
          Satz löschen
        </button>
        <p className="sheet-hint">Ein gelöschter Satz lässt sich 5 Sekunden lang rückgängig machen.</p>
      </form>
    </div>
  );
}
