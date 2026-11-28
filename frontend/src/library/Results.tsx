import { useEffect, useState } from "react";
import { href } from "../router";
import { library, MONTHS, photos, type FolderInfo, type SearchResult, type TagInfo } from "./api";
import { PhotoGrid } from "./PhotoGrid";

const CATEGORY = { theme: "Thème", place: "Lieu", person: "Personne" } as Record<string, string>;

/** Résultats de recherche : ce que la requête a compris, suggestions (années, dossiers, tags), puis les photos. */
export function SearchPage({ q, version }: { q: string; version: number }) {
  const [first, setFirst] = useState<SearchResult | null>(null);
  useEffect(() => setFirst(null), [q]);
  const understood = first?.query;
  const parts = understood
    ? [
        understood.decade && `années ${understood.decade}`,
        understood.month && MONTHS[understood.month - 1].toLowerCase(),
        understood.year && String(understood.year),
        ...understood.words.map((w) => `« ${w} »`),
      ].filter(Boolean)
    : [];
  const sug = first?.suggestions;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">Recherche</div>
          <h1>{q}</h1>
          <div className="sub">{parts.length ? `Cherché : ${parts.join(", ")}` : " "}</div>
        </div>
        <div className="hint">Années (1977), décennies (années 70), mois (juillet 1977) et mots : tags, lieux, dossiers, descriptions, sans tenir compte des accents.</div>
      </div>
      {sug && (sug.years.length > 0 || sug.folders.length > 0 || sug.tags.length > 0) && (
        <div className="chips" aria-label="Suggestions">
          {sug.years.map((y) => (
            <a key={`y${y.year}`} className="chip" href={href({ name: "year", year: y.year })}>
              {y.year} <span className="n">{y.count}</span>
            </a>
          ))}
          {sug.folders.map((f) => (
            <a key={`f${f.id}`} className="chip" href={href({ name: "folder", id: f.id })} title={f.rel_path}>
              <FolderIcon /> {f.name}
            </a>
          ))}
          {sug.tags.map((t) => (
            <a key={`t${t.id}`} className="chip" href={href({ name: "tag", id: t.id })}>
              {CATEGORY[t.category] ?? t.category} · {t.name} <span className="n">{t.count}</span>
            </a>
          ))}
        </div>
      )}
      <PhotoGrid search={q} version={version} onFirstPage={(p) => setFirst(p as SearchResult)} />
    </>
  );
}

export function FolderPage({ id, version }: { id: number; version: number }) {
  const [folders, setFolders] = useState<FolderInfo[] | null>(null);
  useEffect(() => {
    library.folders().then(setFolders);
  }, [version]);
  const f = folders?.find((x) => x.id === id);
  const subs = folders?.filter((x) => x.parent_id === id) ?? [];
  const parent = f && folders?.find((x) => x.id === f.parent_id && x.rel_path);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">
            {parent ? <a className="btn small" href={href({ name: "folder", id: parent.id })}>{parent.name}</a> : "Dossier"}
          </div>
          <h1>{f?.name || "Bibliothèque"}</h1>
          <div className="sub">{f ? `${photos(f.total)} · ${f.rel_path}` : " "}</div>
        </div>
        <div className="hint">L'écran Dossiers complet (arborescence, sélection) arrive avec homelab#397.</div>
      </div>
      {subs.length > 0 && (
        <div className="chips" aria-label="Sous-dossiers">
          {subs.map((s) => (
            <a key={s.id} className="chip" href={href({ name: "folder", id: s.id })}>
              <FolderIcon /> {s.name} <span className="n">{s.total}</span>
            </a>
          ))}
        </div>
      )}
      <PhotoGrid filter={{ folder: id }} version={version} />
    </>
  );
}

export function TagPage({ id, version }: { id: number; version: number }) {
  const [tag, setTag] = useState<TagInfo | null>(null);
  useEffect(() => {
    library.tags().then((ts) => setTag(ts.find((t) => t.id === id) ?? null));
  }, [id, version]);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">{tag ? CATEGORY[tag.category] : "Tag"}</div>
          <h1>{tag?.name ?? " "}</h1>
          <div className="sub">{tag ? photos(tag.count) : " "}</div>
        </div>
      </div>
      <PhotoGrid filter={{ tag: id }} version={version} />
    </>
  );
}

const FolderIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
  </svg>
);
