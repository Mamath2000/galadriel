import { useCallback, useEffect, useRef, useState } from "react";
import type { PhotoItem, PhotoPage } from "./api";

/** Liste de photos chargée par pages (curseur de l'API), partagée entre une grille et la visionneuse.
 *
 * `loadMore()` charge la page suivante (en attendant celle en cours) et rend les photos ajoutées, `[]` à la fin.
 * Changer `key` repart de zéro ; une réponse d'une liste précédente est ignorée.
 */
export function usePager(fetch: (cursor: string | null) => Promise<PhotoPage>, key: string, auto = true) {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined); // undefined : rien de chargé
  const [error, setError] = useState<string | null>(null);
  const nextRef = useRef<string | null | undefined>(undefined);
  const pending = useRef<Promise<PhotoItem[]> | null>(null);
  const generation = useRef(0);
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;

  const loadMore = useCallback(async (): Promise<PhotoItem[]> => {
    while (pending.current) await pending.current.catch(() => []);
    if (nextRef.current === null) return [];
    const gen = generation.current;
    const run = (async () => {
      const page = await fetchRef.current(nextRef.current ?? null);
      if (gen !== generation.current) return [];
      nextRef.current = page.next;
      setNext(page.next);
      setItems((prev) => [...prev, ...page.items]);
      return page.items;
    })();
    pending.current = run;
    try {
      return await run;
    } catch (e) {
      setError((e as Error).message);
      nextRef.current = null;
      setNext(null);
      return [];
    } finally {
      if (pending.current === run) pending.current = null;
    }
  }, []);

  useEffect(() => {
    generation.current += 1;
    pending.current = null;
    nextRef.current = undefined;
    setItems([]);
    setNext(undefined);
    setError(null);
    if (auto) loadMore();
  }, [key, auto, loadMore]);

  return { items, next, error, loadMore, started: next !== undefined };
}

/** Charge la suite quand l'élément observé approche de l'écran. */
export function useInfinite(ref: React.RefObject<Element>, active: boolean, loadMore: () => unknown) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && loadMore(), { rootMargin: "1000px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, active, loadMore]);
}
