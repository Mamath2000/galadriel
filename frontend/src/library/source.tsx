import { createContext, useContext } from "react";
import { href } from "../router";
import { library, type ReadClient } from "./api";

/** D'où viennent les photos affichées et où mènent les liens : la bibliothèque, ou un partage (homelab#428).
 * Les écrans de consultation passent par ce contexte au lieu de supposer `/api/library` et les adresses de l'application. */
export interface Source {
  client: ReadClient;
  links: {
    years: () => string;
    year: (year: number) => string;
    month: (year: number, month: number) => string; // 0 : mois inconnu
    folder: (id: number) => string;
  };
  /** Présent dans un partage : lecture seule, avec ses options. */
  share: { name: string; hideGps: boolean; download: ((uid: string) => string) | null } | null;
}

const LIBRARY: Source = {
  client: library,
  links: {
    years: () => href({ name: "years" }),
    year: (year) => href({ name: "year", year }),
    month: (year, month) => href({ name: "timeline", year, month }),
    folder: (id) => href({ name: "folder", id }),
  },
  share: null,
};

export const SourceContext = createContext<Source>(LIBRARY);
export const useSource = () => useContext(SourceContext);
