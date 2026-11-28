import { useEffect, useRef, useState } from "react";

/** Routage par le fragment d'URL : pas de configuration serveur, liens partageables, retour arrière du navigateur. */
export type Route =
  | { name: "years" }
  | { name: "year"; year: number }
  | { name: "timeline"; year?: number; month?: number; filter?: TimelineFilter }
  | { name: "undated" }
  | { name: "search"; q: string }
  | { name: "folder"; id: number }
  | { name: "tag"; id: number }
  | { name: "folders" }
  | { name: "albums"; edit?: number | "new" }
  | { name: "album"; id: number }
  | { name: "import" };

/** Filtres de la chronologie, tels qu'écrits dans l'URL (`?filtre=lieu`). */
export type TimelineFilter = "lieu" | "a-preciser" | "favoris";
const FILTERS: TimelineFilter[] = ["lieu", "a-preciser", "favoris"];

export function parse(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [head, a, b] = path.split("/");
  const num = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  switch (head) {
    case "explorer": {
      const year = num(a);
      return year ? { name: "year", year } : { name: "years" };
    }
    case "chronologie": {
      const f = new URLSearchParams(query).get("filtre") as TimelineFilter | null;
      return { name: "timeline", year: num(a), month: num(b), filter: f && FILTERS.includes(f) ? f : undefined };
    }
    case "a-dater":
      return { name: "undated" };
    case "recherche":
      return { name: "search", q: new URLSearchParams(query).get("q") ?? "" };
    case "dossier": {
      const id = num(a);
      return id ? { name: "folder", id } : { name: "folders" };
    }
    case "tag": {
      const id = num(a);
      return id ? { name: "tag", id } : { name: "years" };
    }
    case "dossiers":
      return { name: "folders" };
    case "albums": {
      const e = new URLSearchParams(query).get("modifier");
      return { name: "albums", edit: e === "nouveau" ? "new" : num(e ?? undefined) };
    }
    case "album": {
      const id = num(a);
      return id ? { name: "album", id } : { name: "albums" };
    }
    case "importer":
      return { name: "import" };
    default:
      return { name: "years" };
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case "years":
      return "#/explorer";
    case "year":
      return `#/explorer/${r.year}`;
    case "timeline":
      return (
        ["#/chronologie", r.year, r.month].filter((v) => v !== undefined).join("/") +
        (r.filter ? `?filtre=${r.filter}` : "")
      );
    case "undated":
      return "#/a-dater";
    case "search":
      return `#/recherche?${new URLSearchParams({ q: r.q })}`;
    case "folder":
      return `#/dossier/${r.id}`;
    case "tag":
      return `#/tag/${r.id}`;
    case "folders":
      return "#/dossiers";
    case "albums":
      return r.edit === undefined ? "#/albums" : `#/albums?modifier=${r.edit === "new" ? "nouveau" : r.edit}`;
    case "album":
      return `#/album/${r.id}`;
    case "import":
      return "#/importer";
  }
}

/** L'adresse sans `photo=` (visionneuse) : ouvrir ou fermer une photo ne change pas d'écran. */
function screenKey(hash: string): string {
  const [path, q = ""] = hash.split("?");
  const params = new URLSearchParams(q);
  params.delete("photo");
  return `${path}?${params}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  const last = useRef(screenKey(location.hash));
  useEffect(() => {
    const on = () => {
      const key = screenKey(location.hash);
      if (key === last.current) return;
      last.current = key;
      setRoute(parse(location.hash));
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    addEventListener("popstate", on);
    return () => {
      removeEventListener("hashchange", on);
      removeEventListener("popstate", on);
    };
  }, []);
  return route;
}
