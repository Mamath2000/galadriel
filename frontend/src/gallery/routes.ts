/** Adresses d'une galerie de partage (homelab#428) : la suite de `#/galerie/<id>` (compte nommé) ou de
 * `#/partage/<jeton>` (lien secret). Le jeton reste après le `#` : il n'est jamais envoyé dans une adresse. */
import { useEffect, useRef, useState } from "react";
import { screenKey } from "../router";

export type Screen =
  | { name: "folder"; id?: number } // sans id : racine du partage
  | { name: "years" }
  | { name: "year"; year: number }
  | { name: "month"; year: number; month: number } // 0 : mois inconnu
  | { name: "undated" }
  | { name: "search"; q: string };

export function linkToken(hash: string): string | null {
  return /^#\/partage\/([A-Za-z0-9_-]+)(?=[/?]|$)/.exec(hash)?.[1] ?? null;
}

export function parseScreen(hash: string): Screen {
  const [path, query = ""] = hash.split("?");
  const [head, a, b] = path.replace(/^#\/(galerie|partage)\/[^/]+\/?/, "").split("/");
  const num = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  if (head === "annees") return { name: "years" };
  if (head === "annee") {
    const year = num(a);
    const month = num(b);
    if (year === undefined) return { name: "years" };
    return month !== undefined && month <= 12 ? { name: "month", year, month } : { name: "year", year };
  }
  if (head === "sans-date") return { name: "undated" };
  if (head === "recherche") return { name: "search", q: new URLSearchParams(query).get("q") ?? "" };
  return { name: "folder", id: head === "dossier" ? num(a) : undefined };
}

export function screenHref(base: string, s: Screen): string {
  switch (s.name) {
    case "folder":
      return s.id === undefined ? base : `${base}/dossier/${s.id}`;
    case "years":
      return `${base}/annees`;
    case "year":
      return `${base}/annee/${s.year}`;
    case "month":
      return `${base}/annee/${s.year}/${s.month}`;
    case "undated":
      return `${base}/sans-date`;
    case "search":
      return `${base}/recherche?${new URLSearchParams({ q: s.q })}`;
  }
}

/** Écran courant ; ouvrir ou changer de photo dans la visionneuse ne change pas d'écran. */
export function useScreen(): { screen: Screen; key: string } {
  const [key, setKey] = useState(() => screenKey(location.hash));
  const last = useRef(key);
  useEffect(() => {
    const on = () => {
      const next = screenKey(location.hash);
      if (next === last.current) return;
      last.current = next;
      setKey(next);
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    addEventListener("popstate", on);
    return () => {
      removeEventListener("hashchange", on);
      removeEventListener("popstate", on);
    };
  }, []);
  return { screen: parseScreen(key), key };
}
