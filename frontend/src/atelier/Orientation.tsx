import { useCallback, useEffect, useRef, useState } from "react";
import { href } from "../router";
import { atelier, STATE_LABEL, type AtelierPhoto, type LotSummary } from "./api";
import { CropTool } from "./CropTool";
import { Steps } from "./Steps";

export function Orientation({ id, n }: { id: string; n?: number }) {
  const [lot, setLot] = useState<LotSummary | null>(null);
  const [list, setList] = useState<AtelierPhoto[] | null>(null);
  const [idx, setIdx] = useState(n ?? 0);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rotationQueue = useRef(Promise.resolve());
  const rotations = useRef(new Map<string, number>());
  const pending = useRef(0);

  useEffect(() => {
    atelier
      .lot(id)
      .then((r) => {
        setLot(r.lot);
        setList(r.photos);
        setIdx((i) => Math.min(Math.max(0, n ?? 0), Math.max(0, r.photos.length - 1)));
        if (r.plan_error) setError(`plan.json illisible, à corriger à la main : ${r.plan_error}`);
      })
      .catch((e) => setError((e as Error).message));
  }, [id, n]);

  const photo = list?.[idx];

  useEffect(() => {
    setSize(null);
    if (!photo) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      if (live) setSize([image.naturalWidth, image.naturalHeight]);
    };
    image.onerror = () => {
      if (live) setError(`Impossible de charger ${photo.name}.`);
    };
    image.src = atelier.image(photo.id);
    return () => {
      live = false;
    };
  }, [photo?.id, photo?.name]);

  const go = useCallback(
    (i: number) => {
      if (!list?.length) return;
      const next = Math.min(Math.max(0, i), list.length - 1);
      setIdx(next);
      setError(null);
      history.replaceState(null, "", href({ name: "atelier-sense", id, n: next }));
    },
    [list, id],
  );

  const rotate = useCallback(
    (direction: -1 | 1) => {
      if (!photo || photo.error) return;
      const current = rotations.current.get(photo.id) ?? photo.rotate;
      const next = (current + (direction < 0 ? 270 : 90)) % 360;
      rotations.current.set(photo.id, next);
      setList((photos) => photos?.map((p) => (p.id === photo.id ? { ...p, rotate: next } : p)) ?? null);
      pending.current += 1;
      setSaving(true);
      rotationQueue.current = rotationQueue.current.then(async () => {
        try {
          const saved = await atelier.patch(photo.id, { rotate: next });
          setList((photos) =>
            photos?.map((p) =>
              p.id === photo.id ? { ...saved, rotate: rotations.current.get(photo.id) ?? saved.rotate } : p,
            ) ?? null,
          );
          setError(null);
        } catch (e) {
          setError((e as Error).message);
        } finally {
          pending.current -= 1;
          setSaving(pending.current > 0);
        }
      });
    },
    [photo],
  );

  const currentOrientation = !size
    ? "Chargement de l'image…"
    : size[0] === size[1]
      ? "Carré"
      : (size[0] > size[1]) !== (photo!.rotate % 180 !== 0)
        ? "Paysage"
        : "Portrait";

  if (!list || !lot || !photo) {
    return (
      <>
        <Steps current="sense" lotId={id} n={idx} />
        {error && <main className="page"><p className="error">{error}</p></main>}
      </>
    );
  }

  const countsLabel = `${list.length} photos à orienter`;
  const last = idx === list.length - 1;

  return (
    <>
      <Steps current="sense" lotId={id} n={idx} />
      <div className="at-verify at-orientation-screen">
        <header className="at-vhead">
          <a className="btn" href={href({ name: "atelier-lot", id, n: 0 })}>← Vérifier</a>
          <div className="at-vtitle">
            <span>{lot.name} <span className="at-meta">· {photo.files.join(" + ")}</span></span>
            <span className="at-meta">Photo {idx + 1} sur {list.length} · {countsLabel}</span>
          </div>
          <div className="at-grow" />
          <span className={`at-save${error ? " error" : ""}`} role="status">{error ?? (saving ? "Enregistrement…" : "")}</span>
          <span className={`at-state ${photo.state}`}>{STATE_LABEL[photo.state]}</span>
        </header>

        <div className="at-vbody">
          <section className="at-vmain" aria-label="Orientation des photos">
            <div className="at-vimage">
              <div
                className="at-orientation-photo"
                role="button"
                tabIndex={0}
                aria-label={`Tourner la photo. Sens actuel : ${currentOrientation}`}
                onClick={() => rotate(-1)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  rotate(1);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    rotate(e.key === "ArrowRight" ? 1 : -1);
                  }
                }}
              >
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
              <button className="at-nav next" aria-label="Photo suivante" onClick={() => go(idx + 1)} disabled={last}>
                ›
              </button>
            </div>
            <div className="at-keys">
              <span><kbd>←</kbd> tourner à gauche</span>
              <span><kbd>→</kbd> tourner à droite</span>
              <span><kbd>Tab</kbd> puis <kbd>Entrée</kbd> tourner à gauche</span>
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
                  <img src={atelier.thumb(p.id)} alt="" loading="lazy" style={{ transform: `rotate(${p.rotate}deg)` }} />
                  {p.state === "checked" && <span className="badge ok" aria-hidden="true">✓</span>}
                  {p.state === "discarded" && <span className="badge out" aria-hidden="true">×</span>}
                </button>
              ))}
            </div>
          </section>

          <aside className="at-vside" aria-label="Sens de la photo">
            {error && <p className="error">{error}</p>}
            <div className="at-block">
              <span className="at-label">Sens actuel</span>
              <strong className="at-name">{currentOrientation}</strong>
            </div>
            <div className="at-block">
              <span className="at-label">Tourner la photo</span>
              <span className="at-meta">Clic gauche sur la photo : tourner vers la gauche. Clic droit : tourner vers la droite.</span>
            </div>
            <div className="at-grow" />
            {last ? (
              <a className="btn primary at-next" href={href({ name: "atelier-edit", id, n: 0 })}>Recadrage et tags →</a>
            ) : (
              <button className="btn primary at-next" onClick={() => go(idx + 1)}>Photo suivante →</button>
            )}
          </aside>
        </div>
      </div>
    </>
  );
}
