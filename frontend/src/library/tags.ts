import { useEffect, useState } from "react";
import { atelier } from "../atelier/api";
import { library, type TagCategory, type TagRef } from "./api";

export interface KnownTag extends TagRef {
  count: number; // photos de la bibliothèque, plus celles de l'atelier si demandé
}

/** Tags connus (bibliothèque, et atelier avec `withAtelier`), les plus utilisés d'abord ; une erreur donne une liste vide. */
export function useKnownTags(withAtelier = false): KnownTag[] {
  const [known, setKnown] = useState<KnownTag[]>([]);
  useEffect(() => {
    let live = true;
    Promise.all([library.tags().catch(() => []), withAtelier ? atelier.tags().catch(() => []) : []]).then(([lib, at]) => {
      const byName = new Map<string, KnownTag>();
      // L'atelier d'abord : ses tags sont ceux du travail en cours, ils gardent leur catégorie.
      for (const t of [...at, ...lib]) {
        const k = t.name.toLowerCase();
        const hit = byName.get(k);
        if (hit) hit.count += t.count;
        else byName.set(k, { name: t.name, category: t.category as TagCategory, count: t.count });
      }
      if (live) setKnown([...byName.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
    });
    return () => {
      live = false;
    };
  }, [withAtelier]);
  return known;
}

/** Tags connus, complétés par ceux de `used` qui n'y sont pas encore (créés depuis le chargement) : placés en tête, ils
 * sont proposés tout de suite sur la photo suivante (homelab#488). */
export function withUsedTags(known: KnownTag[], used: TagRef[]): KnownTag[] {
  const seen = new Set(known.map((t) => t.name.toLowerCase()));
  const fresh = new Map<string, KnownTag>();
  for (const t of used) {
    const k = t.name.toLowerCase();
    if (seen.has(k)) continue;
    const hit = fresh.get(k);
    if (hit) hit.count++;
    else fresh.set(k, { name: t.name, category: t.category, count: 1 });
  }
  return fresh.size ? [...fresh.values(), ...known] : known;
}

/** Catégorie d'un tag connu (même nom, sans tenir compte de la casse), sinon undefined. */
export function knownCategory(known: KnownTag[], name: string): TagCategory | undefined {
  const k = name.trim().toLowerCase();
  return known.find((t) => t.name.toLowerCase() === k)?.category;
}
