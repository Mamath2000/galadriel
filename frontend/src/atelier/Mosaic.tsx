import { useCallback, useEffect, useState } from "react";
import { href } from "../router";
import { atelier, photoTransform, STATE_LABEL, type AtelierPhoto, type LotSummary } from "./api";

const LOT_KEY = "galadriel.atelier.lot";

/** Dernier lot traité (Trier, Retoucher) : la barre des étapes y renvoie depuis les autres écrans. */
export function rememberLot(id: string) {
  try {
    localStorage.setItem(LOT_KEY, id);
  } catch {
    /* stockage indisponible */
  }
}
export function rememberedLot(): string | null {
  try {
    return localStorage.getItem(LOT_KEY);
  } catch {
    return null;
  }
}

/** Photos d'un lot de l'atelier, rechargeables. */
export function useLot(id: string) {
  const [lot, setLot] = useState<LotSummary | null>(null);
  const [list, setList] = useState<AtelierPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      const r = await atelier.lot(id);
      setLot(r.lot);
      setList(r.photos);
      setError(r.plan_error ? `plan.json illisible, à corriger à la main : ${r.plan_error}` : null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    rememberLot(id);
    reload();
  }, [reload, id]);
  /** Remplace une photo de la liste (réponse du serveur ou modification affichée tout de suite). */
  const put = useCallback((id: string, patch: Partial<AtelierPhoto>) => {
    setList((l) => l && l.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);
  return { lot, list, setList, error, setError, reload, put };
}

const SIZE_KEY = "galadriel.atelier.tile";

/** Taille des vignettes des mosaïques (px), gardée dans le navigateur. */
export function useTileSize(): [number, (n: number) => void] {
  const [size, setSize] = useState(() => {
    try {
      return Number(localStorage.getItem(SIZE_KEY)) || 180;
    } catch {
      return 180;
    }
  });
  const set = (n: number) => {
    setSize(n);
    try {
      localStorage.setItem(SIZE_KEY, String(n));
    } catch {
      /* stockage indisponible : la taille n'est pas gardée */
    }
  };
  return [size, set];
}

export function TileSize({ size, onChange }: { size: number; onChange: (n: number) => void }) {
  return (
    <label className="at-size">
      Taille
      <input type="range" min={110} max={340} step={10} value={size} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

/** En-tête des écrans d'un lot : retour aux lots, nom du lot, résumé, état de l'enregistrement. */
export function LotHead({ lot, meta, save }: { lot: LotSummary; meta: React.ReactNode; save?: string | null }) {
  return (
    <header className="at-mhead">
      <a className="btn small" href={href({ name: "atelier" })}>← Lots</a>
      <div className="at-vtitle">
        <span>{lot.name}</span>
        <span className="at-meta">{meta}</span>
      </div>
      <div className="at-grow" />
      {save && <span className="at-save" role="status">{save}</span>}
    </header>
  );
}

/** Vignette d'une photo telle qu'elle sera rendue : rotation et noir et blanc appliqués (image entière). */
export function TileImage({ photo }: { photo: AtelierPhoto }) {
  return (
    <img
      src={atelier.thumb(photo.id, photo.v)}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      className={photo.rotate % 180 ? "turned" : undefined}
      style={{ transform: photoTransform(photo), filter: photo.bw ? "grayscale(1)" : undefined }}
    />
  );
}

/** Photo agrandie par-dessus la mosaïque : ← → pour naviguer, Échap pour fermer ; `actions` sous l'image. */
export function Lightbox(p: {
  list: AtelierPhoto[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
  onKey?: (e: KeyboardEvent, photo: AtelierPhoto) => boolean; // vrai si la touche est traitée
  actions?: (photo: AtelierPhoto) => React.ReactNode;
}) {
  const photo = p.list[p.index];
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") p.onClose();
      else if (e.key === "ArrowLeft") p.onIndex(Math.max(0, p.index - 1));
      else if (e.key === "ArrowRight") p.onIndex(Math.min(p.list.length - 1, p.index + 1));
      else if (!(photo && p.onKey?.(e, photo))) return;
      e.preventDefault();
      e.stopPropagation();
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  });
  if (!photo) return null;
  return (
    <div className="at-lightbox" role="dialog" aria-modal="true" aria-label={`Photo ${p.index + 1} sur ${p.list.length}`} onClick={p.onClose}>
      <div className="at-lb-head" onClick={(e) => e.stopPropagation()}>
        <span>{photo.name}</span>
        <span className="at-meta">Photo {p.index + 1} sur {p.list.length} · {STATE_LABEL[photo.state]}</span>
        <div className="at-grow" />
        <button className="icon-btn" aria-label="Fermer" onClick={p.onClose}>×</button>
      </div>
      <div className="at-lb-image">
        <img
          src={atelier.image(photo.id)}
          alt=""
          className={photo.rotate % 180 ? "turned" : undefined}
          style={{ transform: photoTransform(photo), filter: photo.bw ? "grayscale(1)" : undefined }}
          onClick={(e) => e.stopPropagation()}
        />
        <button className="at-nav prev" aria-label="Photo précédente" disabled={p.index === 0} onClick={(e) => { e.stopPropagation(); p.onIndex(p.index - 1); }}>‹</button>
        <button className="at-nav next" aria-label="Photo suivante" disabled={p.index === p.list.length - 1} onClick={(e) => { e.stopPropagation(); p.onIndex(p.index + 1); }}>›</button>
      </div>
      {p.actions && <div className="at-lb-actions" onClick={(e) => e.stopPropagation()}>{p.actions(photo)}</div>}
    </div>
  );
}

/** Résultat recadré en plein écran, le reste de l'application grisé. Échap, clic ailleurs ou × pour fermer. */
export function Result(p: { src: string; name: string; onClose: () => void }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") p.onClose();
      e.preventDefault(); // les raccourcis de l'écran dessous restent inactifs
      e.stopPropagation();
    };
    addEventListener("keydown", on, true);
    return () => removeEventListener("keydown", on, true);
  });
  return (
    <div className="at-lightbox" role="dialog" aria-modal="true" aria-label="Résultat recadré" onClick={p.onClose}>
      <div className="at-lb-head" onClick={(e) => e.stopPropagation()}>
        <span>{p.name}</span>
        <span className="at-meta">Résultat recadré</span>
        <div className="at-grow" />
        <button className="icon-btn" aria-label="Fermer" autoFocus onClick={p.onClose}>×</button>
      </div>
      <div className="at-lb-image">
        {failed ? <p className="error">Aperçu indisponible.</p> : <img src={p.src} alt="Photo recadrée" onError={() => setFailed(true)} onClick={(e) => e.stopPropagation()} />}
      </div>
    </div>
  );
}
