import { useEffect, useState } from "react";
import { formatDate, library, photos, type PhotoItem } from "./api";
import { ops, type OpInfo, type OpPreview } from "./ops";

/**
 * Ordre des photos d'un dossier (homelab#422) : glisser-déposer (ou les flèches de chaque photo), puis les fichiers sont
 * renumérotés `<nom du dossier> - 001…` dans cet ordre. Photos du dossier seulement, sans ses sous-dossiers.
 */
export function Reorder(p: { folder: number; name: string; tile: number; onDone: (op: OpInfo) => void; onCancel: () => void }) {
  const [order, setOrder] = useState<PhotoItem[] | null>(null);
  const [initial, setInitial] = useState<string[]>([]);
  const [drag, setDrag] = useState<number | null>(null);
  const [check, setCheck] = useState<OpPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const all: PhotoItem[] = [];
      let cursor: string | null = null;
      do {
        const page = await library.photos({ folder: p.folder, sort: "name", direct: true }, cursor, 500);
        all.push(...page.items);
        cursor = page.next;
      } while (cursor && all.length < 5000);
      if (live) {
        setOrder(all);
        setInitial(all.map((i) => i.uid));
      }
    })().catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [p.folder]);

  const move = (from: number, to: number) => {
    if (!order || to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [it] = next.splice(from, 1);
    next.splice(to, 0, it);
    setOrder(next);
    setCheck(null);
  };

  const byDate = () => {
    if (!order) return;
    const key = (i: PhotoItem) => i.taken_at ?? "9999";
    setOrder([...order].sort((a, b) => key(a).localeCompare(key(b)) || (a.name ?? "").localeCompare(b.name ?? "", "fr")));
    setCheck(null);
  };

  const changed = !!order && order.some((it, i) => it.uid !== initial[i]);

  const review = async () => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      setCheck(await ops.preview({ kind: "reorder", folder: p.folder, uids: order.map((i) => i.uid) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!order) return;
    setBusy(true);
    setError(null);
    try {
      p.onDone(await ops.run({ kind: "reorder", folder: p.folder, uids: order.map((i) => i.uid) }));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  if (error && !order) return <p className="error">{error}</p>;
  if (!order) return <p className="muted">Chargement des photos du dossier…</p>;

  return (
    <section className="reorder" aria-label="Ordre des photos">
      <div className="reorder-bar" role="toolbar" aria-label="Ordre">
        <span>
          <strong>Ordre des photos</strong> · {photos(order.length).toLowerCase()} de « {p.name} » (sans les sous-dossiers). Glissez une photo, ou utilisez ses
          flèches.
        </span>
        <span className="grow" />
        <button className="btn" onClick={byDate} disabled={busy}>
          Trier par date
        </button>
        <button className="btn" onClick={p.onCancel} disabled={busy}>
          Annuler
        </button>
        <button className="btn primary" onClick={review} disabled={busy || !changed}>
          Enregistrer l'ordre…
        </button>
      </div>

      {check && (
        <div className={`reorder-check ${check.ok ? "" : "bad"}`} role="status">
          {check.ok ? (
            <>
              {photos(check.renamed)} renommée(s) en « {p.name} - 001… » dans ce nouvel ordre. Annulable depuis l'historique.
              <button className="btn primary" onClick={save} disabled={busy}>
                {busy ? "Renommage…" : "Confirmer"}
              </button>
            </>
          ) : (
            check.errors.map((m) => (
              <span key={m} className="error">
                {m}
              </span>
            ))
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <ol className="reorder-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${p.tile}px, 1fr))` }}>
        {order.map((it, i) => (
          <li
            key={it.uid}
            className={`reorder-item ${drag === i ? "dragging" : ""}`}
            draggable
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = "move";
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null) move(drag, i);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
          >
            <img src={library.thumb(it.uid)} alt="" loading="lazy" draggable={false} style={{ height: p.tile }} />
            <div className="ro-meta">
              <span className="n">{i + 1}</span>
              <span className="nm" title={it.name}>
                {it.name}
              </span>
            </div>
            <div className="ro-moves">
              <button aria-label={`Avancer la photo ${i + 1} (${formatDate(it)})`} onClick={() => move(i, i - 1)} disabled={i === 0}>
                ←
              </button>
              <button aria-label={`Reculer la photo ${i + 1} (${formatDate(it)})`} onClick={() => move(i, i + 1)} disabled={i === order.length - 1}>
                →
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
