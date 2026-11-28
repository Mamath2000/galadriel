import { useRef } from "react";
import { formatDate, library, type PhotoFilter, type PhotoPage } from "./api";
import { useInfinite, usePager } from "./pager";
import { Tile } from "./Tile";
import { useViewer } from "./viewer";

/** Grille de photos à défilement continu (pages de l'API par curseur) : liste filtrée ou résultats de recherche. */
export function PhotoGrid({
  filter,
  search,
  version,
  onFirstPage,
}: {
  filter?: PhotoFilter;
  search?: string;
  version: number;
  onFirstPage?: (page: PhotoPage) => void;
}) {
  const viewer = useViewer();
  const sentinel = useRef<HTMLDivElement>(null);
  const key = JSON.stringify({ filter, search, version });
  const pager = usePager(
    async (cursor) => {
      const page = search !== undefined ? await library.search(search, cursor) : await library.photos(filter ?? {}, cursor);
      if (!cursor) onFirstPage?.(page);
      return page;
    },
    key,
  );
  useInfinite(sentinel, !!pager.next, pager.loadMore);

  if (pager.error) return <p className="error">{pager.error}</p>;
  if (!pager.started && !pager.items.length) return null;
  if (!pager.items.length) return <div className="notice">Aucune photo.</div>;
  return (
    <>
      <div className="grid">
        {pager.items.map((p) => (
          <Tile key={p.uid} uid={p.uid} label={`Ouvrir la photo, ${formatDate(p)}`} onOpen={() => viewer.open(p.uid, { items: pager.items, more: pager.loadMore })}>
            <span className="date">{formatDate(p)}</span>
          </Tile>
        ))}
      </div>
      <div ref={sentinel} className="sentinel" />
    </>
  );
}
