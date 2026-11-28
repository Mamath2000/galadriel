import { useCallback, useEffect, useRef, useState } from "react";
import { formatDate, library, type PhotoFilter, type PhotoItem, type PhotoPage } from "./api";
import { Tile } from "./Tile";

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
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined); // undefined = première page pas encore lue
  const [error, setError] = useState<string | null>(null);
  const loading = useRef(false);
  const sentinel = useRef<HTMLDivElement>(null);
  const key = JSON.stringify({ filter, search });

  const load = useCallback(
    async (cursor: string | null | undefined, reset: boolean) => {
      if (loading.current) return;
      loading.current = true;
      try {
        const page = search !== undefined ? await library.search(search, cursor) : await library.photos(filter ?? {}, cursor);
        if (reset) onFirstPage?.(page);
        setItems((prev) => (reset ? page.items : [...prev, ...page.items]));
        setNext(page.next);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        loading.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  useEffect(() => {
    setItems([]);
    setNext(undefined);
    setError(null);
    loading.current = false;
    load(null, true);
  }, [load, version]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && load(next, false), { rootMargin: "800px" });
    io.observe(el);
    return () => io.disconnect();
  }, [next, load]);

  if (error) return <p className="error">{error}</p>;
  if (next === undefined && items.length === 0) return null;
  if (items.length === 0) return <div className="notice">Aucune photo.</div>;
  return (
    <>
      <div className="grid">
        {items.map((p) => (
          <Tile key={p.uid} uid={p.uid}>
            <span className="date">{formatDate(p)}</span>
          </Tile>
        ))}
      </div>
      <div ref={sentinel} className="sentinel" />
    </>
  );
}
