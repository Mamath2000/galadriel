import { useCallback, useEffect, useState } from "react";
import { href } from "../router";
import { atelier, STATE_LABEL, type AtelierPhoto, type LotSummary, type PhotoState } from "./api";
import { CropTool } from "./CropTool";
import { Steps } from "./Steps";

export function Check({ id, n }: { id: string; n?: number }) {
  const [lot, setLot] = useState<LotSummary | null>(null);
  const [list, setList] = useState<AtelierPhoto[] | null>(null);
  const [idx, setIdx] = useState(n ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    atelier
      .lot(id)
      .then((r) => {
        setLot(r.lot);
        setList(r.photos);
        setIdx((i) => Math.min(Math.max(0, n ?? r.lot.next ?? 0), Math.max(0, r.photos.length - 1)));
        if (r.plan_error) setError(`plan.json illisible, à corriger à la main : ${r.plan_error}`);
      })
      .catch((e) => setError((e as Error).message));
  }, [id, n]);

  const photo = list?.[idx];
  const todo = list?.filter((p) => p.state === "todo").length ?? 0;
  const done = list !== null && todo === 0;

  const go = useCallback(
    (i: number) => {
      if (!list?.length) return;
      const next = Math.min(Math.max(0, i), list.length - 1);
      setIdx(next);
      history.replaceState(null, "", href({ name: "atelier-lot", id, n: next }));
    },
    [list, id],
  );

  const mark = useCallback(
    async (state: PhotoState) => {
      if (!photo || photo.error || saving) return;
      setSaving(true);
      setError(null);
      try {
        const saved = await atelier.patch(photo.id, { state });
        const updated = list!.map((p) => (p.id === saved.id ? saved : p));
        setList(updated);
        const nextTodo = updated.findIndex((p) => p.state === "todo");
        if (nextTodo >= 0) go(nextTodo);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setSaving(false);
      }
    },
    [photo, saving, list, go],
  );

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowLeft") go(idx - 1);
      else if (e.key === "ArrowRight") go(idx + 1);
      else if (e.key === "Enter" && !target.closest("button, a")) void mark("checked");
      else if (e.key.toLowerCase() === "x" && !target.closest("button, a")) void mark("discarded");
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [go, idx, mark]);

  if (!list || !lot || !photo) {
    return (
      <>
        <Steps current="check" lotId={id} n={idx} />
        {error && <main className="page"><p className="error">{error}</p></main>}
      </>
    );
  }

  const countsLabel = `${list.filter((p) => p.state === "checked").length} vérifiées · ${list.filter((p) => p.state === "discarded").length} écartées · ${todo} à vérifier`;

  return (
    <>
      <Steps current="check" lotId={id} n={idx} />
      <div className="at-verify at-check-screen">
        <header className="at-vhead">
          <a className="btn" href={href({ name: "atelier" })}>← Lots</a>
          <div className="at-vtitle">
            <span>{lot.name} <span className="at-meta">· {photo.files.join(" + ")}</span></span>
            <span className="at-meta">Photo {idx + 1} sur {list.length} · {countsLabel}</span>
          </div>
          <div className="at-grow" />
          <span className={`at-state ${photo.state}`}>{STATE_LABEL[photo.state]}</span>
        </header>

        <div className="at-vbody">
          <section className="at-vmain" aria-label="Vérifier la photo">
            <div className="at-vimage">
              <div className="at-check-photo">
                <CropTool
                  src={atelier.image(photo.id)}
                  rotate={photo.rotate}
                  bw={photo.bw}
                  corners={null}
                  onChange={() => {}}
                />
              </div>
              <button className="at-nav prev" aria-label="Photo précédente" onClick={() => go(idx - 1)} disabled={idx === 0}>
                ‹
              </button>
              <button className="at-nav next" aria-label="Photo suivante" onClick={() => go(idx + 1)} disabled={idx === list.length - 1}>
                ›
              </button>
            </div>
            <div className="at-keys">
              <span><kbd>Entrée</kbd> vérifiée</span>
              <span><kbd>X</kbd> écarter</span>
              <span><kbd>← →</kbd> naviguer</span>
            </div>
            <div className="at-strip">
              {list.map((p, i) => (
                <button
                  key={p.id}
                  className={`at-thumb${i === idx ? " on" : ""}`}
                  onClick={() => go(i)}
                  aria-label={`Photo ${i + 1}, ${STATE_LABEL[p.state].toLowerCase()}`}
                  aria-current={i === idx ? "true" : undefined}
                >
                  <img src={atelier.thumb(p.id)} alt="" loading="lazy" />
                  {p.state === "checked" && <span className="badge ok" aria-hidden="true">✓</span>}
                  {p.state === "discarded" && <span className="badge out" aria-hidden="true">×</span>}
                </button>
              ))}
            </div>
          </section>

          <aside className="at-vside" aria-label="Vérification">
            {error && <p className="error">{error}</p>}
            <div className="at-block">
              <span className="at-label">Cette photo</span>
              {photo.error ? (
                <p className="error">JSON illisible : {photo.error}</p>
              ) : (
                <span className="at-meta">Confirme que la photo appartient au lot, ou écarte-la.</span>
              )}
            </div>
            <div className="at-grow" />
            {done ? (
              <div className="at-report" role="status">
                <div className="at-grow">
                  <strong>Vérification terminée.</strong>
                  <span>{countsLabel}.</span>
                </div>
                <a className="btn primary" href={href({ name: "atelier-sense", id, n: 0 })}>Passer à l'étape Sens</a>
              </div>
            ) : (
              <div className="at-row">
                <button className="btn" onClick={() => void mark("discarded")} disabled={saving || !photo || !!photo.error}>Écarter</button>
                <button className="btn primary at-next" onClick={() => void mark("checked")} disabled={saving || !photo || !!photo.error}>Valider, suivante</button>
              </div>
            )}
          </aside>
        </div>
      </div>
    </>
  );
}
