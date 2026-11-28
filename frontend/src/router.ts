import { useEffect, useState } from "react";

/** Routage par le fragment d'URL : pas de configuration serveur, liens partageables, retour arrière du navigateur. */
export type Route =
  | { name: "years" }
  | { name: "year"; year: number }
  | { name: "timeline"; year?: number; month?: number }
  | { name: "undated" }
  | { name: "folders" }
  | { name: "albums" }
  | { name: "import" };

export function parse(hash: string): Route {
  const [head, a, b] = hash.replace(/^#\/?/, "").split("/");
  const num = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : undefined);
  switch (head) {
    case "explorer": {
      const year = num(a);
      return year ? { name: "year", year } : { name: "years" };
    }
    case "chronologie":
      return { name: "timeline", year: num(a), month: num(b) };
    case "a-dater":
      return { name: "undated" };
    case "dossiers":
      return { name: "folders" };
    case "albums":
      return { name: "albums" };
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
      return ["#/chronologie", r.year, r.month].filter((v) => v !== undefined).join("/");
    case "undated":
      return "#/a-dater";
    case "folders":
      return "#/dossiers";
    case "albums":
      return "#/albums";
    case "import":
      return "#/importer";
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parse(location.hash));
      window.scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return route;
}
