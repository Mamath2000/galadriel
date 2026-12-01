import { call, json } from "./api";
import { ops } from "./ops";

/** Date et lieu par lot, file « À dater » (homelab#400). */
export interface UndatedGroup {
  folder_id: number;
  rel_path: string;
  name: string;
  count: number;
  cover: string[];
  /** Piste d'après les photos datées du même dossier. */
  hint: { dated: number; first: string; last: string; proposal: string } | null;
}

export interface UsedPlace {
  place: string;
  count: number;
}

export type BatchTarget = { uids: string[] } | { folder: number; direct?: boolean };

export interface BatchRequest {
  date?: string;
  place?: string;
  keep_dates: boolean;
  keep_places: boolean;
}

export interface BatchResult {
  photos: number;
  updated: number;
  skipped: number;
  failed: { uid: string; error: string }[];
  op_ids: number[];
}

export const batch = {
  undated: () => call<{ total: number; groups: UndatedGroup[] }>("/api/library/undated"),
  places: (q: string) => call<UsedPlace[]>(`/api/library/places?q=${encodeURIComponent(q)}`),
  edit: (target: BatchTarget, r: BatchRequest) => call<BatchResult>("/api/library/edit", json("POST", { ...target, ...r })),
  /** Annule des opérations dans l'ordre inverse de leur écriture. */
  undoAll: async (ids: number[]) => {
    for (const id of [...ids].reverse()) await ops.undo(id);
  },
};

export type Precision = "year" | "month" | "day" | "time";

export interface DateParts {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
}

export const emptyParts = (): DateParts => ({ year: "", month: "", day: "", hour: "", minute: "" });

/** Date saisie → texte pour l'API (AAAA, AAAA-MM, AAAA-MM-JJ, AAAA-MM-JJ HH:MM) ; null tant qu'elle est incomplète. */
export function dateText(precision: Precision, d: DateParts): string | null {
  const two = (v: string) => v.padStart(2, "0");
  if (!/^\d{4}$/.test(d.year)) return null;
  if (precision === "year") return d.year;
  if (!d.month) return null;
  if (precision === "month") return `${d.year}-${two(d.month)}`;
  if (!d.day) return null;
  const day = `${d.year}-${two(d.month)}-${two(d.day)}`;
  if (precision === "day") return day;
  if (d.hour === "" || d.minute === "") return null;
  return `${day} ${two(d.hour)}:${two(d.minute)}`;
}

/** Texte de date de l'API → précision et champs de saisie (pour reprendre une piste). */
export function parseDate(text: string): { precision: Precision; parts: DateParts } {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?: (\d{2}):(\d{2}))?)?)?$/.exec(text);
  const parts = emptyParts();
  if (!m) return { precision: "year", parts };
  parts.year = m[1];
  parts.month = m[2] ? String(Number(m[2])) : "";
  parts.day = m[3] ? String(Number(m[3])) : "";
  parts.hour = m[4] ?? "";
  parts.minute = m[5] ?? "";
  return { precision: m[4] ? "time" : m[3] ? "day" : m[2] ? "month" : "year", parts };
}
