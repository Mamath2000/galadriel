import { useCallback, useEffect, useRef, useState } from "react";
import { atelier, type AtelierPhoto, type PhotoPatch } from "./api";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Enregistrement au fil de l'eau : modifications regroupées par photo, envoyées `delay` ms après la dernière (ou tout
 * de suite avec `flush`), dans l'ordre. La réponse du serveur fait foi, sauf pour les champs modifiés depuis l'envoi. */
export function useSaver(onSaved: (p: AtelierPhoto, stillPending: PhotoPatch | undefined) => void, delay = 400) {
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
    }
    return chain.current;
  }, []);

  const queue = useCallback(
    (id: string, patch: PhotoPatch) => {
      pending.current.set(id, { ...pending.current.get(id), ...patch });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, delay);
    },
    [flush, delay],
  );

  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      flush();
    };
  }, [flush]);

  const label = status === "saving" ? "Enregistrement…" : status === "saved" ? "Enregistré" : status === "error" ? error : "";
  return { queue, flush, status, error, label };
}
