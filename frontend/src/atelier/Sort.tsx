import { useCallback, useState } from "react";
import { fmt, photos as nPhotos } from "../library/api";
import { href } from "../router";
import { atelier, type AtelierPhoto } from "./api";
import "./atelier.css";
import { DateHead, useDateView } from "./dates";
import { JobBar, useJobs } from "./jobs";
import { Lightbox, LotHead, Result, TileImage, TileSize, useLot, useTileSize } from "./Mosaic";
import { useSaver } from "./saver";
import { Steps } from "./Steps";

const LEFT = 270; // quart de tour vers la gauche (rotation horaire de 270°)
const RIGHT = 90;

/** Atelier, étape 2 : mosaïque du lot. Clic gauche / droit : tourner la photo vers la gauche / la droite ;
 * glisser : changer sa place ; ✕ ou glisser dans « Mises de côté » : l'écarter. */
export function Sort({ id }: { id: string }) {
  const { lot, list, setList, error, setError, put, reload } = useLot(id);
  const [size, setSize] = useTileSize();
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string | null; zone: "keep" | "aside" } | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [result, setResult] = useState<{ id: string; name: string; v: number } | null>(null); // aperçu de la photo finale
  const [version, setVersion] = useState(0);
  const dates = useDateView(); // lot « téléphone » : intertitres par date (homelab#476)
  const thumbs = useJobs().find((j) => j.atelier_lots.includes(id) && j.running); // miniatures en préparation (#475)
  const saver = useSaver(
    useCallback((p: AtelierPhoto, still) => put(p.id, { ...p, ...still }), [put]),
    300,
  );

  const kept = list?.filter((p) => p.state !== "discarded") ?? [];
  const aside = list?.filter((p) => p.state === "discarded") ?? [];

  const turn = (p: AtelierPhoto, by: number) => {
    if (p.error) return;
    // Photo retournée (miroir) : tourner à gauche à l'écran = tourner à droite avant le miroir.
    const rotate = (p.rotate + (p.flip ? 360 - by : by)) % 360;
    put(p.id, { rotate });
    saver.queue(p.id, { rotate });
  };
  /** Miroir horizontal ; vertical = miroir + demi-tour. */
  const mirror = (p: AtelierPhoto, vertical: boolean) => {
    if (p.error) return;
    const patch = { flip: !p.flip, rotate: vertical ? (p.rotate + 180) % 360 : p.rotate };
    put(p.id, patch);
    saver.queue(p.id, patch);
  };
  const setAside = (p: AtelierPhoto, out: boolean) => {
    if (p.error) return;
    const state = out ? "discarded" : "todo";
    put(p.id, { state });
    saver.queue(p.id, { state });
    setVersion((v) => v + 1);
  };

  /** Nouvel ordre : affiché tout de suite, puis enregistré (mises de côté à la fin) ; refusé : l'ordre du serveur revient. */
  const moveTo = (pid: string, before: string | null, zone: "keep" | "aside") => {
    if (!list) return;
    const p = list.find((x) => x.id === pid);
    if (!p || p.error) return;
    const state = zone === "aside" ? "discarded" : p.state === "discarded" ? "todo" : p.state;
    const moved = { ...p, state } as AtelierPhoto;
    const rest = list.filter((x) => x.id !== pid);
    const at = before ? rest.findIndex((x) => x.id === before) : -1;
    if (at >= 0) rest.splice(at, 0, moved);
    else if (zone === "aside") rest.push(moved);
    else rest.splice(rest.map((x) => x.state !== "discarded").lastIndexOf(true) + 1, 0, moved);
    setList(rest);
    if (state !== p.state) {
      saver.queue(p.id, { state });
      setVersion((v) => v + 1);
    }
    const ids = [...rest.filter((x) => x.state !== "discarded"), ...rest.filter((x) => x.state === "discarded")].map((x) => x.id);
    void saver
      .flush()
      .then(() => atelier.orderLot(id, ids))
      .catch((e) => {
        setError((e as Error).message);
        reload();
      });
  };

  const preview = async (p: AtelierPhoto) => {
    await saver.flush(); // l'aperçu est rendu depuis les réglages enregistrés
    setResult({ id: p.id, name: p.name, v: Date.now() });
  };

  const onDrop = (zone: "keep" | "aside", before: string | null) => (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (drag && drag !== before) moveTo(drag, before, zone);
    setDrag(null);
    setOver(null);
  };
  const dragOver = (zone: "keep" | "aside", target: string | null) => (e: React.DragEvent) => {
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    if (over?.id !== target || over?.zone !== zone) setOver({ id: target, zone });
  };

  const key = (p: AtelierPhoto, i: number) => (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (e.altKey && (k === "ArrowLeft" || k === "ArrowRight")) {
      if (k === "ArrowLeft" && i === 0) return;
      const to = kept[i + (k === "ArrowLeft" ? -1 : 2)];
      moveTo(p.id, to ? to.id : null, "keep");
    } else if (k === "ArrowLeft") turn(p, LEFT);
    else if (k === "ArrowRight") turn(p, RIGHT);
    else if (k === "x" || k === "X" || k === "Delete") setAside(p, p.state !== "discarded");
    else if (k === "Enter" || k === " ") setZoom(kept.indexOf(p));
    else return;
    e.preventDefault();
  };

  if (error && !list) return <><Steps current="sort" lotId={id} /><main className="page"><p className="error">{error}</p></main></>;
  if (!list || !lot) return <Steps current="sort" lotId={id} />;

  const first = list.findIndex((p) => p.state === "todo");
  const tile = (p: AtelierPhoto, i: number, zone: "keep" | "aside") => (
    <div
      key={p.id}
      role="button"
      tabIndex={0}
      draggable={!p.error}
      className={`at-tile${zone === "aside" ? " out" : ""}${drag === p.id ? " dragging" : ""}${over?.id === p.id ? " drop" : ""}${p.error ? " bad" : ""}`}
      aria-label={`${p.name}, position ${i + 1}${p.rotate ? `, tournée de ${p.rotate}°` : ""}. Clic : tourner à gauche ; clic droit : à droite.`}
      title={p.error ? `JSON illisible : ${p.error}` : p.name}
      onClick={() => turn(p, LEFT)}
      onContextMenu={(e) => {
        e.preventDefault();
        turn(p, RIGHT);
      }}
      onDoubleClick={(e) => e.preventDefault()}
      onKeyDown={key(p, i)}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", p.id);
        setDrag(p.id);
      }}
      onDragEnd={() => {
        setDrag(null);
        setOver(null);
      }}
      onDragOver={dragOver(zone, p.id)}
      onDrop={onDrop(zone, p.id)}
    >
      <TileImage photo={p} />
      {zone === "keep" && <span className="at-num">{i + 1}</span>}
      <span className="at-tile-tools" onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        {zone === "keep" && (
          <>
            <button className="at-tool view" aria-label={`Aperçu de la photo finale de ${p.name}`} title="Aperçu de la photo finale (cadre et réglages appliqués)" disabled={!!p.error} onClick={() => preview(p)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="10.5" cy="10.5" r="6.5" />
                <path d="M15.5 15.5L21 21" />
              </svg>
            </button>
            <button className="at-tool full" aria-label={`Plein écran : ${p.name}`} title="Plein écran (photo d'origine)" onClick={() => setZoom(kept.indexOf(p))}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
            </button>
            <a
              className="at-tool edit"
              aria-label={`Retoucher ${p.name}`}
              title="Retoucher cette photo"
              href={href({ name: "atelier-edit", id, n: list.indexOf(p) })}
              onClick={() => void saver.flush()}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16z" />
                <path d="M13.5 6.5l4 4" />
              </svg>
            </a>
          </>
        )}
        <button
          className={`at-tool ${zone === "keep" ? "aside" : "back"}`}
          aria-label={zone === "keep" ? `Mettre ${p.name} de côté` : `Reprendre ${p.name}`}
          title={zone === "keep" ? "Mettre de côté" : "Reprendre"}
          disabled={!!p.error}
          onClick={() => setAside(p, zone === "keep")}
        >
          {zone === "keep" ? "✕" : "↩"}
        </button>
      </span>
      {p.state === "checked" && zone === "keep" && <span className="at-tile-ok" title="Validée à l'étape Retoucher">✓</span>}
    </div>
  );

  return (
    <>
      <Steps current="sort" lotId={id} version={version} />
      <div className="at-mosaic-page" style={{ "--tile": `${size}px` } as React.CSSProperties}>
        <LotHead
          lot={lot}
          meta={`${nPhotos(kept.length)}${aside.length ? ` · ${fmt(aside.length)} mise(s) de côté` : ""}`}
          save={saver.label}
        />
        <div className="at-mtools">
          <span className="at-meta">
            <strong>Clic gauche</strong> : tourner à gauche · <strong>clic droit</strong> : à droite · <strong>glisser</strong> : changer la place ·{" "}
            <strong>✕</strong> : mettre de côté
          </span>
          <div className="at-grow" />
          {thumbs && <JobBar job={thumbs} />}
          <TileSize size={size} onChange={setSize} />
        </div>
        {error && <p className="error">{error}</p>}

        <section
          className={`at-mosaic${over?.zone === "keep" && !over.id ? " drop-end" : ""}`}
          aria-label="Photos du lot, dans l'ordre"
          onDragOver={dragOver("keep", null)}
          onDrop={onDrop("keep", null)}
        >
          {dates.entries(kept).map((e) => (e.kind === "head" ? <DateHead key={e.key} head={e} onToggle={dates.toggle} /> : tile(e.item, e.index, "keep")))}
          {kept.length === 0 && <div className="at-empty">Toutes les photos sont mises de côté.</div>}
        </section>

        <section
          className={`at-aside${over?.zone === "aside" ? " drop" : ""}`}
          aria-label="Photos mises de côté"
          onDragOver={dragOver("aside", null)}
          onDrop={onDrop("aside", null)}
        >
          <div className="at-section-head">
            <h2>Mises de côté</h2>
            <span>{aside.length ? `${nPhotos(aside.length)} · non exportées, archivées à l'exécution du plan` : "glisser une photo ici pour l'écarter"}</span>
          </div>
          {aside.length > 0 && <div className="at-mosaic small">{aside.map((p, i) => tile(p, i, "aside"))}</div>}
        </section>

        <footer className="at-mfoot">
          <span className="at-meta">
            <kbd>←</kbd> <kbd>→</kbd> tourner · <kbd>Alt</kbd>+<kbd>← →</kbd> déplacer · <kbd>X</kbd> mettre de côté · <kbd>Entrée</kbd> agrandir
          </span>
          <div className="at-grow" />
          <a
            className="btn primary"
            href={href({ name: "atelier-edit", id, n: first >= 0 ? first : list.findIndex((p) => p.state !== "discarded") })}
            onClick={() => void saver.flush()}
          >
            Retoucher →
          </a>
        </footer>
      </div>

      {result && <Result src={atelier.rendered(result.id, result.v)} name={result.name} onClose={() => setResult(null)} />}

      {zoom !== null && (
        <Lightbox
          list={kept}
          index={Math.min(zoom, kept.length - 1)}
          onIndex={setZoom}
          onClose={() => setZoom(null)}
          onKey={(e, p) => {
            if (e.key === "r" || e.key === "R") turn(p, e.shiftKey ? LEFT : RIGHT);
            else if (e.key === "x" || e.key === "X") setAside(p, true);
            else return false;
            return true;
          }}
          actions={(p) => (
            <>
              <button className="btn" onClick={() => turn(p, LEFT)}>↺ Gauche</button>
              <button className="btn" onClick={() => turn(p, RIGHT)}>↻ Droite</button>
              <button className="btn" onClick={() => mirror(p, false)} title="Miroir horizontal">⇆ Inverser</button>
              <button className="btn" onClick={() => mirror(p, true)} title="Miroir vertical">⇅ Inverser</button>
              <button className="btn" onClick={() => setAside(p, true)}>✕ Mettre de côté</button>
            </>
          )}
        />
      )}
    </>
  );
}

