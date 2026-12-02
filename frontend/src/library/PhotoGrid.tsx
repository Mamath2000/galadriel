import { useRef } from "react";
import { formatDate, type PhotoFilter, type PhotoPage } from "./api";
import { useInfinite, usePager } from "./pager";
import { useSource } from "./source";
import { Tile } from "./Tile";
import { useViewer } from "./viewer";

/** Grille de photos à défilement continu (pages de l'API par curseur) : liste filtrée ou résultats de recherche. */
export function PhotoGrid({
  filter,
  search,
  version,
  onFirstPage,
  tile,
  empty = "Aucune photo.",
}: {
  filter?: PhotoFilter;
  search?: string;
  version: number;
  onFirstPage?: (page: PhotoPage) => void;
  tile?: number; // côté d'une case en pixels (réglage « Taille »)
  empty?: string;
}) {
  const { client, share } = useSource();
  const viewer = useViewer();
  const sentinel = useRef<HTMLDivElement>(null);
  const key = JSON.stringify({ filter, search, version });
  const pager = usePager(
    async (cursor) => {
      const page = search !== undefined ? await client.search(search, cursor) : await client.photos(filter ?? {}, cursor);
      if (!cursor) onFirstPage?.(page);
      return page;
    },
    key,
  );
  useInfinite(sentinel, !!pager.next, pager.loadMore);

  if (pager.error) return <p className="error">{pager.error}</p>;
  if (!pager.started && !pager.items.length) return null;
  if (!pager.items.length) return <div className="notice">{empty}</div>;
  return (
    <>
      <div className="grid" style={tile ? ({ "--tile": `${tile}px` } as React.CSSProperties) : undefined}>
        {pager.items.map((p) => (
          <Tile key={p.uid} uid={p.uid} label={`Ouvrir la photo, ${formatDate(p)}`} onOpen={() => viewer.open(p.uid, { items: pager.items, more: pager.loadMore })}>
            {share ? (
              <span className="cap">
                <strong>{formatDate(p)}</strong>
                {p.place && <span>{p.place}</span>}
              </span>
            ) : (
              <span className="date">{formatDate(p)}</span>
            )}
          </Tile>
        ))}
      </div>
      <div ref={sentinel} className="sentinel" />
    </>
  );
}
