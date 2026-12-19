import { useCallback, useEffect, useRef, useState } from "react";
import { atelier, type AtelierPhoto, type PhotoPatch } from "./api";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Envois en cours, tous écrans confondus : les lectures de l'atelier les attendent (`saved`), l'écran suivant ne lit donc
 * jamais un état d'avant le dernier enregistrement. */
let writes: Promise<unknown> = Promise.resolve();
export const saved = () => writes;

/** Enregistrement différé : modifications regroupées par photo, envoyées dans l'ordre par `flush`, ou `delay` ms après la
 * dernière (`null` : seulement par `flush`). La réponse du serveur fait foi, sauf pour les champs modifiés depuis
 * l'envoi. */
export function useSaver(onSaved: (p: AtelierPhoto, stillPending: PhotoPatch | undefined) => void, delay: number | null = 400) {
  const pending = useRef(new Map<string, PhotoPatch>());
  const timer = useRef<number>();
  const chain = useRef<Promise<void>>(Promise.resolve());
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const batch = [...pending.current];
    pending.current.clear();
    if (batch.length) {
      setStatus("saving");
      chain.current = chain.current.then(async () => {
        for (const [id, patch] of batch) {
          try {
            const p = await atelier.patch(id, patch);
            saved.current(p, pending.current.get(id));
            setStatus("saved");
            setError(null);
          } catch (e) {
            setStatus("error");
            setError((e as Error).message);
          }
        }
      });
      writes = Promise.all([writes, chain.current]);
    }
    return chain.current;
  }, []);

  const queue = useCallback(
    (id: string, patch: PhotoPatch) => {
      pending.current.set(id, { ...pending.current.get(id), ...patch });
      window.clearTimeout(timer.current);
      if (delay !== null) timer.current = window.setTimeout(flush, delay);
    },
    [flush, delay],
  );

  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", hide);
    addEventListener("pagehide", flush); // page fermée ou rechargée
    return () => {
      document.removeEventListener("visibilitychange", hide);
      removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const label = status === "saving" ? "Enregistrement…" : status === "saved" ? "Enregistré" : status === "error" ? error : "";
  return { queue, flush, status, error, label };
}
