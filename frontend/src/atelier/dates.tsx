import { useState } from "react";
import type { AtelierPhoto } from "./api";

/** Vue par date des photos du téléphone (homelab#476) : intertitres année › mois › jour insérés dès que la date de prise
 * de vue change dans l'ordre courant (l'ordre reste libre : une photo déplacée prend son propre intertitre), repliables.
 * Les photos sans date sont sous « Sans date ». Affichage seulement : rien n'est créé ni regroupé. */

export type Level = 0 | 1 | 2; // année, mois, jour
export interface Head {
  kind: "head";
  key: string;
  level: Level;
  label: string;
  count: number; // photos de la section, repliée ou non
  ids: string[];
  collapsed: boolean;
}
export type Entry<T> = Head | { kind: "item"; item: T; index: number };

const parts = (taken: string | null): string[] | null => (taken ? [taken.slice(0, 4), taken.slice(0, 7), taken.slice(0, 10)] : null);

export function headLabel(level: Level, prefix: string): string {
  if (prefix === "none") return "Sans date";
  const [y, m, d] = prefix.split("-").map(Number);
  if (level === 0) return String(y);
  const at = new Date(y, m - 1, d || 1);
  if (level === 1) return at.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  return at.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}

/** Jour court pour les repères du bandeau de Retoucher : « 17 déc. 2026 », ou « Sans date ». */
export const shortDay = (taken: string | null) =>
  taken ? new Date(`${taken.slice(0, 10)}T12:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "Sans date";

/** Liste à afficher : intertitres et photos, sans les photos (ni les intertitres) des sections repliées. */
export function withDateHeads<T extends { id: string; taken: string | null }>(items: T[], collapsed: Set<string>): Entry<T>[] {
  const out: Entry<T>[] = [];
  let prev: string[] | null | undefined; // undefined : avant la première photo
  let hiddenBelow: number | null = null; // niveau d'un intertitre replié : ce qui est en dessous est masqué
  const open: Head[] = []; // intertitres en cours, par niveau
  items.forEach((item, index) => {
    const cur = parts(item.taken);
    let from: number | null = null; // premier niveau qui change
    if (prev === undefined || (cur === null) !== (prev === null)) from = 0;
    else if (cur && prev) from = cur.findIndex((v, i) => v !== prev![i]);
    if (from === -1) from = null;
    if (from !== null) {
      const levels: Level[] = cur ? ([0, 1, 2] as Level[]).slice(from) : [0];
      open.length = levels[0];
      for (const level of levels) {
        const prefix = cur ? cur[level] : "none";
        const key = `${level}:${prefix}:${item.id}`;
        const head: Head = { kind: "head", key, level, label: headLabel(level, prefix), count: 0, ids: [], collapsed: collapsed.has(key) };
        open[level] = head;
        if (hiddenBelow !== null && level <= hiddenBelow) hiddenBelow = null;
        if (hiddenBelow === null) {
          out.push(head);
          if (head.collapsed) hiddenBelow = level;
        }
      }
    }
    for (const h of open) {
      h.count++;
      h.ids.push(item.id);
    }
    if (hiddenBelow === null) out.push({ kind: "item", item, index });
    prev = cur;
  });
  return out;
}

/** Vue par date d'une liste de photos : seulement pour un lot « téléphone » dont au moins une photo a une date. */
export function useDateView() {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const entries = <T extends AtelierPhoto>(items: T[]): Entry<T>[] =>
    items.length && items[0].kind === "phone" && items.some((p) => p.taken) ? withDateHeads(items, collapsed) : items.map((item, index) => ({ kind: "item", item, index }));
  return { entries, toggle };
}

/** Intertitre de la vue par date, sur toute la largeur de la grille. `extra` : actions (ex. « Sélectionner »). */
export function DateHead({ head, onToggle, extra }: { head: Head; onToggle: (key: string) => void; extra?: React.ReactNode }) {
  return (
    <div className={`at-datehead l${head.level}`}>
      <button className="at-datehead-btn" aria-expanded={!head.collapsed} onClick={() => onToggle(head.key)}>
        <span className="at-datehead-arrow" aria-hidden="true">{head.collapsed ? "▸" : "▾"}</span>
        <span className="at-datehead-label">{head.label}</span>
        <span className="at-meta">{head.count} photo{head.count > 1 ? "s" : ""}</span>
      </button>
      {extra}
    </div>
  );
}
