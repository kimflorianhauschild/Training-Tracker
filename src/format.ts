import type { StrengthSet } from "./db";

/** Heutiges Datum als YYYY-MM-DD in der Ortszeit des Geräts (nicht UTC). */
export function today(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });
}

/** Kurzes Datum ohne Jahr, z. B. „Do., 01.10.“ */
export function formatShortDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("de-DE", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit"
  });
}

/** „Heute“, „Gestern“, „Vor 3 Tagen“ oder kurzes Datum (großgeschrieben, steht vorne). */
export function formatRelativeDay(iso: string): string {
  const t = new Date(today() + "T00:00:00").getTime();
  const d = new Date(iso + "T00:00:00").getTime();
  const days = Math.round((t - d) / 86_400_000);
  if (days === 0) return "Heute";
  if (days === 1) return "Gestern";
  if (days > 1 && days < 7) return `Vor ${days} Tagen`;
  return formatShortDate(iso);
}

export function formatNumber(value: number | string): string {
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

export function formatWeight(value: number | string | "bodyweight"): string {
  return value === "bodyweight" ? "Körpergewicht" : `${formatNumber(value)} kg`;
}

export function formatStrengthPerformance(set: StrengthSet): string {
  if (set.performanceType === "time") {
    return `${set.reps} mit ${formatWeight(set.weightKg)}`;
  }
  return `${formatNumber(set.reps)} × ${formatWeight(set.weightKg)}`;
}

/** Kurzform für Chips und Listen: „3 × 140 kg“, „5 × KG“, „45 Sekunden“. */
export function formatSetShort(set: StrengthSet): string {
  const w =
    set.weightKg === "bodyweight" ? "KG" : `${formatNumber(set.weightKg)} kg`;
  if (set.performanceType === "time") {
    return set.weightKg === "bodyweight" ? String(set.reps) : `${set.reps} · ${w}`;
  }
  return `${formatNumber(set.reps)} × ${w}`;
}

export function groupByDate<T extends { date: string }>(items: T[]): [string, T[]][] {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const arr = map.get(item.date) ?? [];
    arr.push(item);
    map.set(item.date, arr);
  }
  return [...map.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
}

/** Zahl aus einem Eingabefeld lesen (Komma oder Punkt). */
export function parseNumber(value: string): number | null {
  const v = value.trim().replace(",", ".");
  if (!/^-?\d+(?:\.\d+)?$/.test(v)) return null;
  return Number(v);
}

/** Zahl für ein Eingabefeld formatieren (deutsches Komma, ohne Tausenderpunkt). */
export function numberToInput(n: number): string {
  return String(Math.round(n * 100) / 100).replace(".", ",");
}

/** Passende Beispiel-Übung je Bereich für den Platzhalter bei „Neue Übung“. */
const EXAMPLE_EXERCISES: [RegExp, string][] = [
  [/brust|chest/, "Bankdrücken"],
  [/rücken|ruecken|back|lat/, "Klimmzüge"],
  [/schulter|shoulder/, "Schulterdrücken"],
  [/bizeps|biceps/, "Langhantel-Curls"],
  [/trizeps|triceps/, "Dips"],
  [/unterarm|forearm|griff/, "Handgelenk-Curls"],
  [/finger/, "Hangboard 20 mm"],
  [/wade/, "Wadenheben"],
  [/po\b|gesäß|glute/, "Hip Thrust"],
  [/bein|leg|oberschenkel/, "Kniebeugen"],
  [/bauch|core|rumpf|abs/, "Crunches"],
  [/nacken|trapez/, "Shrugs"],
  [/cardio|ausdauer/, "Rudergerät"],
  [/ganzkörper|ganzkoerper|full/, "Burpees"]
];

export function exampleExercise(areaName: string): string {
  const name = areaName.toLowerCase();
  const hit = EXAMPLE_EXERCISES.find(([re]) => re.test(name));
  return hit ? hit[1] : "Name der Übung";
}
