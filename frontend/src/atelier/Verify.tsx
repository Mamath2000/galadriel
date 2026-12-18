import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import type { TagRef } from "../library/api";
import "../library/editor.css";
import { mirrorH, mirrorV, turn, type Orient, type Turn } from "../library/orient";
import { useKnownTags } from "../library/tags";
import { href, type Route } from "../router";
import { atelier, formatGroupDate, optionsText, sharedMeta, STATE_LABEL, type AtelierPhoto, type CropRatio, type PhotoPatch, type Point, type RawWb } from "./api";
import "./atelier.css";
import { CropTool } from "./CropTool";
import { fixedFrame, frameAt, framePortrait, fromView, guessRatio, hasRatio, INSET, orderCorners, straighten, tilt, toView, viewRect, type Rect } from "./crop";
import { Result, TileImage, useGroup } from "./Mosaic";
import { shortDay } from "./dates";
import { PhoneExif } from "./PhoneExif";
import { PhotoMeta } from "./PhotoMeta";
import { ResetDialog } from "./ResetDialog";
import { useSaver } from "./saver";
import { Steps } from "./Steps";
import { TagZone } from "./TagZone";

const FRAMES: { value: CropRatio | null; label: string; title: string }[] = [
  { value: "orig", label: "Origine", title: "Proportion de la photo : le cadre se réduit sans la déformer" },
  { value: "3:2", label: "3:2", title: "Tirage 10×15" },
  { value: "4:3", label: "4:3", title: "Classique" },
  { value: "1:1", label: "1:1", title: "Carré" },
  { value: "16:9", label: "16:9", title: "Panoramique" },
  { value: null, label: "Libre", title: "4 coins libres" },
];
const WBS: { value: RawWb; label: string; title: string }[] = [
  { value: "camera", label: "Appareil", title: "Balance des blancs de la prise de vue" },
  { value: "auto", label: "Auto", title: "Moyenne grise : les couleurs se compensent" },
  { value: "daylight", label: "Jour", title: "Lumière du jour, sans correction" },
];
/** `2026-11-20T10:15` → « 20 novembre 2026 à 10:15 ». */
/** Export sans ré-encodage : lot « téléphone », JPEG, ni recadré ni en noir et blanc. */
const copiesAsIs = (p: AtelierPhoto) => p.kind === "phone" && (p.source ?? (p.has_jpeg ? "jpeg" : "raw")) === "jpeg" && !p.corners && !p.bw;
const fmtEv = (ev: number) => (ev === 0 ? "0 EV" : `${ev > 0 ? "+" : "−"}${Math.abs(ev).toString().replace(".", ",")} EV`);
const DEFAULT_RATIO: CropRatio = "orig"; // homelab#478
const FRAME_KEY = "galadriel.atelier.frame";
const STRIP = 6; // vignettes de part et d'autre de la photo courante

/** Réglages repris d'une photo à la suivante (photo jamais recadrée). */
interface Carry {
  ratio: CropRatio | null;
  bw: boolean;
  // Cadre de la photo précédente, repère affiché : coins (null = image entière) ; absent = pas encore de photo réglée.
  // `image` : sens de l'image affichée, pour transposer le cadre quand la photo suivante est dans l'autre sens.
  frame?: { view: Point[] | null; zone: Rect; portrait: boolean; image: boolean };
}

function savedRatio(): CropRatio | null {
  try {
    const v = localStorage.getItem(FRAME_KEY);
    return v === "free" ? null : v && FRAMES.some((f) => f.value === v) ? (v as CropRatio) : DEFAULT_RATIO;
  } catch {
    return DEFAULT_RATIO;
  }
}
function saveRatio(r: CropRatio | null) {
  try {
    localStorage.setItem(FRAME_KEY, r ?? "free");
  } catch {
    /* stockage indisponible */
  }
}

/** Atelier, étape 3 : un groupe photo par photo, dans son ordre — cadre, couleurs, description, tags.
 * « Valider, suivante » rend la photo vérifiée : seules les vérifiées s'exportent. Une photo jamais recadrée reprend
 * tels quels les réglages de la précédente : cadre (place, taille, forme), support, noir et blanc. */
export function Verify({ id, group: gid, n }: { id: string; group: string; n?: number }) {
  const { group, list, error, setError, put } = useGroup(gid);
  const [idx, setIdx] = useState<number | null>(null); // rang dans le groupe
  const [resetting, setResetting] = useState<{ busy: boolean; error: string | null } | null>(null); // annuler la retouche ?
  const [natural, setNatural] = useState<{ id: string; size: [number, number] } | null>(null);
  const detected = useRef(new Map<string, Point[] | null>()); // bords détectés (cette session)
  const carry = useRef<Carry>({ ratio: savedRatio(), bw: false });
  const tagInput = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<number | null>(null); // ouverte : jeton d'actualisation de l'image
  const known = useKnownTags(true);
  const saver = useSaver(useCallback((p: AtelierPhoto, still: PhotoPatch | undefined) => put(p.id, { ...p, ...still }), [put]));

  const keptIdx = list?.map((p, i) => (p.state !== "discarded" ? i : -1)).filter((i) => i >= 0) ?? [];
  // Photo de départ : le rang demandé (ou la suivante gardée), sinon la première à valider.
  useEffect(() => {
    if (!list || idx !== null) return;
    const want = n ?? list.findIndex((p) => p.state === "todo");
    setIdx(keptIdx.find((i) => i >= Math.max(0, want)) ?? keptIdx[0] ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const photo = idx !== null ? list?.[idx] : undefined;
  const editable = !!photo && !photo.error;
  const size = natural && photo && natural.id === photo.id ? natural.size : null;
  const pos = idx !== null ? keptIdx.indexOf(idx) : -1;
  const prev = pos > 0 ? list?.[keptIdx[pos - 1]] : undefined;

  const edit = useCallback(
    (patch: PhotoPatch) => {
      if (!photo || photo.error) return;
      put(photo.id, patch);
      saver.queue(photo.id, patch);
    },
    [photo, put, saver],
  );

  /** Réglages de la photo courante, gardés pour la suivante. */
  const remember = useCallback(() => {
    if (!photo || photo.error) return;
    const c = carry.current;
    c.ratio = photo.crop_ratio;
    c.bw = photo.bw;
    if (size) {
      c.frame = {
        view: photo.corners ? photo.corners.map((pt) => toView(pt, photo.rotate)) : null,
        zone: viewRect(photo.corners, photo.rotate),
        portrait: framePortrait(photo.corners, photo.rotate, size),
        image: framePortrait(null, photo.rotate, size),
      };
    }
  }, [photo, size]);

  const go = useCallback(
    (i: number | undefined) => {
      if (i === undefined || !list?.[i]) return;
      remember();
      saver.flush();
      setIdx(i);
      history.replaceState(null, "", href({ name: "atelier-edit", id, group: gid, n: i }));
    },
    [list, saver, id, gid, remember],
  );
  const step = (d: -1 | 1) => go(keptIdx[pos + d]);

  // Aperçu rapide : les deux photos suivantes se chargent pendant qu'on retouche celle-ci (un RAW se développe en 1 à 2 s).
  const ahead = [list?.[keptIdx[pos + 1]], list?.[keptIdx[pos + 2]]].filter((p): p is AtelierPhoto => !!p && !p.error);
  const aheadKey = ahead.map((p) => atelier.image(p.id, p.raw)).join(" ");
  useEffect(() => {
    const imgs = aheadKey ? aheadKey.split(" ").map((src) => Object.assign(new Image(), { src })) : [];
    return () => {
      for (const i of imgs) i.src = ""; // photo quittée avant la fin : on n'attend plus
    };
  }, [aheadKey]);

  // Photo jamais recadrée (image chargée) : réglages et cadre repris tels quels de la photo précédente (même place,
  // même taille, même forme) ; première photo réglée : bords détectés, cadre placé dedans avec une marge.
  // Pas de détection pour une photo du téléphone : c'est une photo entière, pas un tirage posé sur un fond ; son cadre
  // part de l'image entière, à sa propre proportion (homelab#478).
  useEffect(() => {
    if (!photo || photo.kind !== "phone" || photo.error || photo.state !== "todo" || photo.corners || photo.crop_ratio || detected.current.has(photo.id)) return;
    detected.current.set(photo.id, null); // une fois : « Libre » choisi ensuite reste libre
    put(photo.id, { crop_ratio: "orig" });
    saver.queue(photo.id, { crop_ratio: "orig" });
  }, [photo, put, saver]);
  useEffect(() => {
    if (!photo || photo.kind === "phone" || !size || photo.error || photo.state !== "todo" || photo.corners || detected.current.has(photo.id)) return;
    detected.current.set(photo.id, null);
    const c = carry.current;
    const ratio = photo.crop_ratio ?? c.ratio;
    const base: PhotoPatch = {};
    // Première photo réglée : le format (3:2, 4:3…) est reconnu d'après les bords détectés, sinon d'après l'image ;
    // il ne reprend le dernier choix que si rien n'est reconnu. Un cadre libre choisi à la main reste libre.
    const identify = !photo.crop_ratio && c.ratio !== null;
    if (ratio !== photo.crop_ratio && !(identify && !c.frame)) base.crop_ratio = ratio;
    if (photo.detect_mode !== "auto") base.detect_mode = "auto"; // le support (tirage, diapo) n'est plus à choisir
    if (c.bw !== photo.bw) base.bw = c.bw;
    const apply = (patch: PhotoPatch) => {
      put(photo.id, patch);
      saver.queue(photo.id, patch);
    };
    // Photo dans l'autre sens (portrait après paysage…) : cadre transposé, ses marges suivent (gauche → haut).
    const prev = c.frame && (framePortrait(null, photo.rotate, size) === c.frame.image ? c.frame : transpose(c.frame));
    if (prev) {
      // Cadre fixe repris à l'identique (inclinaison comprise) s'il garde sa proportion sur cette photo.
      const same = prev.view && orderCorners(prev.view.map((pt) => fromView(pt, photo.rotate)));
      if (same && ratio && hasRatio(same, photo.rotate, ratio, size)) base.corners = same;
      else if (prev.view && ratio) base.corners = frameAt(prev.zone, photo.rotate, ratio, size, prev.portrait);
      else if (prev.view) base.corners = orderCorners(prev.view.map((pt) => fromView(pt, photo.rotate)));
      if (Object.keys(base).length) apply(base);
      return;
    }
    if (Object.keys(base).length) apply(base);
    atelier
      .detect(photo.id, "auto")
      .then(({ corners }) => {
        detected.current.set(photo.id, corners);
        const found = identify ? (guessRatio(corners, photo.rotate, size) ?? (corners ? guessRatio(null, photo.rotate, size) : null) ?? ratio) : ratio;
        if (!found) return corners && apply({ corners });
        apply({ crop_ratio: found, corners: fixedFrame(corners, photo.rotate, found, size, undefined, corners ? INSET : 0) });
      })
      .catch(() => {});
  }, [photo, size, put, saver]);

  // Cadre fixe qui n'a pas (ou plus) sa proportion : refait dans les bords détectés ou le cadre actuel.
  useEffect(() => {
    if (!photo?.crop_ratio || !photo.corners || !size || photo.error || photo.state !== "todo") return;
    if (hasRatio(photo.corners, photo.rotate, photo.crop_ratio, size)) return;
    const d = detected.current.get(photo.id);
    edit({ corners: fixedFrame(d ?? photo.corners, photo.rotate, photo.crop_ratio, size, undefined, d ? INSET : 0) });
  }, [photo, size, edit]);

  const chooseFrame = (ratio: CropRatio | null) => {
    if (!photo) return;
    saveRatio(ratio);
    carry.current.ratio = ratio;
    if (!ratio || !size) return edit({ crop_ratio: ratio });
    // Bords détectés, ou coins libres posés sur les bords du tirage : le cadre se place dedans, avec la marge.
    const d = detected.current.get(photo.id);
    const edges = d ?? (!photo.crop_ratio ? photo.corners : null);
    edit({ crop_ratio: ratio, corners: fixedFrame(edges ?? photo.corners, photo.rotate, ratio, size, undefined, edges ? INSET : 0) });
  };
  const turnFrame = () => {
    if (!photo?.crop_ratio || !size) return;
    const d = detected.current.get(photo.id) ?? null;
    edit({ corners: fixedFrame(d, photo.rotate, photo.crop_ratio, size, !framePortrait(photo.corners, photo.rotate, size), d ? INSET : 0) });
  };
  const detect = async () => {
    if (!photo || photo.error) return;
    try {
      const { corners } = await atelier.detect(photo.id, "auto");
      detected.current.set(photo.id, corners);
      const framed = photo.crop_ratio && size && corners ? fixedFrame(corners, photo.rotate, photo.crop_ratio, size, undefined, INSET) : corners;
      if (corners) edit({ corners: framed });
      if (!corners) setError("Aucun bord net trouvé : placez le cadre à la main.");
      else setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setTags = (tags: TagRef[]) => edit({ tags });
  const addPrevTags = (): PhotoPatch => {
    if (!photo || !prev) return {};
    const add = prev.tags.filter((t) => !photo.tags.some((x) => x.name.toLowerCase() === t.name.toLowerCase()));
    return add.length ? { tags: [...photo.tags, ...add] } : {};
  };
  const samePrev = () => {
    const patch = addPrevTags();
    if (patch.tags) edit(patch);
  };
  /** Date et lieu de la précédente (les siens, sinon ceux de son groupe) qui diffèrent de ceux de la photo courante. */
  const prevMeta = (): PhotoPatch => {
    // Photo du téléphone : date et lieu viennent de son EXIF, ne changent que par « Modifier » (homelab#477).
    if (!photo || !prev || photo.kind === "phone") return {};
    const a = effMeta(prev);
    const b = effMeta(photo);
    const patch: PhotoPatch = {};
    if (a.date && a.date !== b.date) patch.date = a.date;
    if (a.place !== b.place || a.geo?.lat !== b.geo?.lat || a.geo?.lon !== b.geo?.lon) {
      patch.place = a.place;
      patch.geo = a.place ? a.geo : null;
    }
    return patch;
  };
  /** Date, lieu et tags de la précédente d'un coup. */
  const allPrev = () => {
    const patch = { ...prevMeta(), ...addPrevTags() };
    if (Object.keys(patch).length) edit(patch);
  };

  const validate = () => {
    if (!photo || photo.error) return;
    if (photo.state !== "checked") edit({ state: "checked" });
    if (pos < keptIdx.length - 1) step(1);
    else {
      remember();
      saver.flush();
    }
  };
  /** Loupe : enregistre d'abord, pour que l'aperçu montre exactement l'état courant. */
  const openPreview = async () => {
    if (!photo || photo.error) return;
    await saver.flush();
    setPreview(Date.now());
  };
  const putAside = () => {
    if (!photo || photo.error) return;
    edit({ state: "discarded" });
    go(keptIdx[pos + 1] ?? keptIdx[pos - 1]);
  };

  // Raccourcis : ignorés dans un champ de saisie et avec Ctrl / Alt / Cmd.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (resetting) return;
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, button, [contenteditable]")) return;
      const k = e.key;
      if (k === "ArrowLeft") step(-1);
      else if (k === "ArrowRight") step(1);
      else if (k === "Enter") validate();
      else if (k === "x" || k === "X") putAside();
      else if ((k === "b" || k === "B") && photo) edit({ bw: !photo.bw });
      else if (k === "t" || k === "T") tagInput.current?.focus();
      else if (k === "p" || k === "P") allPrev();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });

  /** Change d'écran une fois tout enregistré : l'écran suivant relit l'atelier. */
  const leave = (route: Route) => async (e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    await saver.flush();
    location.hash = href(route);
  };
  const reset = async () => {
    setResetting({ busy: true, error: null });
    try {
      await saver.flush();
      await atelier.resetGroup(gid);
      location.hash = href({ name: "atelier-lot", id, group: gid });
    } catch (e) {
      setResetting({ busy: false, error: (e as Error).message });
    }
  };

  if (error && !list) return <><Steps current="edit" lotId={id} /><main className="page"><p className="error">{error}</p></main></>;
  if (!list || !group) return <Steps current="edit" lotId={id} />;
  if (!photo || photo.state === "discarded")
    return (
      <>
        <Steps current="edit" lotId={id} />
        <main className="page">
          <div className="notice">
            Plus aucune photo à retoucher dans ce groupe. <a href={href({ name: "atelier-edit", id })}>Groupes du lot</a>
          </div>
        </main>
      </>
    );

  const source = photo.source ?? (photo.has_jpeg ? "jpeg" : "raw"); // fichier effectivement utilisé
  const kept = keptIdx.map((i) => list[i]);
  const checked = kept.filter((p) => p.state === "checked").length;
  const allDone = checked === kept.length;
  const strip = kept.slice(Math.max(0, pos - STRIP), pos + STRIP + 1);
  const prevNew = prev?.tags.filter((t) => !photo.tags.some((x) => x.name.toLowerCase() === t.name.toLowerCase())) ?? [];
  const metaNew = prevMeta();
  const hasMetaNew = "date" in metaNew || "place" in metaNew;
  const pm = prev ? effMeta(prev) : null;
  const carryText = pm ? [photo.kind === "phone" ? null : pm.date ? formatGroupDate(pm.date) : null, photo.kind === "phone" ? null : pm.place, prevNew.length ? prevNew.map((t) => t.name).join(", ") : null].filter(Boolean).join(" · ") : "";

  // Rotation et miroirs : même logique que l'éditeur de la bibliothèque (le miroir est appliqué après la rotation).
  const orient: Orient = { r: ((photo.rotate % 360) + 360) % 360 as Turn, f: photo.flip };
  const reorient = (o: Orient) => edit({ rotate: o.r, flip: o.f });
  const ico = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  const tiltDeg = size && photo.corners ? tilt(photo.corners, photo.rotate, size) : 0;

  return (
    <>
      <Steps current="edit" lotId={id} version={checked} />
      <div className="at-verify">
        <header className="at-mhead">
          <a className="btn small" href={href({ name: "atelier-edit", id })} onClick={leave({ name: "atelier-edit", id })}>← Groupes du lot</a>
          <div className="at-vtitle">
            <span>{group.name}</span>
            <span className="at-meta">
              Photo {pos + 1} sur {kept.length} · {checked > 1 ? `${checked} validées` : `${checked} validée`}
              {group.options && ` · ${optionsText(group.options)}`} · {photo.files.join(" + ")}
            </span>
          </div>
          <div className="at-grow" />
          {saver.label && <span className={`at-save${saver.status === "error" ? " error" : ""}`} role="status">{saver.label}</span>}
          <button className="btn small" onClick={() => setResetting({ busy: false, error: null })}>Annuler la retouche…</button>
        </header>

        <div className="at-vbody">
          <section className="at-vmain" aria-label="Recadrage">
            <div className="pe-toolbar at-toolbar" role="toolbar" aria-label="Outils d'image">
              <button className="pe-tool" aria-label="Quart de tour à gauche" disabled={!editable} onClick={() => reorient(turn(orient, -90))}>
                <svg {...ico}><path d="M4 4v6h6" /><path d="M4.5 10A8 8 0 1112 20" /></svg>
              </button>
              <button className="pe-tool" aria-label="Quart de tour à droite" disabled={!editable} onClick={() => reorient(turn(orient, 90))}>
                <svg {...ico}><path d="M20 4v6h-6" /><path d="M19.5 10A8 8 0 1012 20" /></svg>
              </button>
              <button className="pe-tool txt" aria-label="Demi-tour" disabled={!editable} onClick={() => reorient(turn(orient, 180))}>180°</button>
              <span className="pe-sep" />
              <button className="pe-tool" aria-label="Miroir horizontal (gauche ↔ droite)" disabled={!editable} onClick={() => reorient(mirrorH(orient))}>
                <svg {...ico}><path d="M12 3v18" strokeDasharray="2 3" /><path d="M8 7L3 17h5zM16 7l5 10h-5z" /></svg>
              </button>
              <button className="pe-tool" aria-label="Miroir vertical (haut ↔ bas)" disabled={!editable} onClick={() => reorient(mirrorV(orient))}>
                <svg {...ico}><path d="M3 12h18" strokeDasharray="2 3" /><path d="M7 8L17 3v5zM7 16l10 5v-5z" /></svg>
              </button>
              <span className="pe-sep" />
              <button className="pe-tool" aria-label="Voir le résultat recadré" title="Voir le résultat recadré" disabled={!editable} onClick={openPreview}>
                <svg {...ico}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
              </button>
              <span className="pe-sep" />
              <span className="pe-lbl">Cadre</span>
              <div className="pe-chips" role="radiogroup" aria-label="Forme du cadre">
                {FRAMES.map((f) => {
                  const on = (photo.crop_ratio ?? null) === f.value;
                  return (
                    <label key={f.label} className={`pe-chip${on ? " on" : ""}`} title={f.title}>
                      <input type="radio" name="frame" checked={on} disabled={!editable} onChange={() => chooseFrame(f.value)} />
                      {f.label}
                    </label>
                  );
                })}
              </div>
              {photo.crop_ratio && (
                <button className="pe-chip" disabled={!editable || !size} onClick={turnFrame} title="Passer le cadre en portrait ou en paysage">⟲ Pivoter</button>
              )}
              <button className="pe-chip" disabled={!editable} onClick={() => detect()} title="Détecter les bords de la photo">Détecter</button>
              <button className="pe-chip" disabled={!editable || !photo.corners} onClick={() => edit({ corners: null })} title="Annuler le recadrage : image entière">Entière</button>
              <span className="pe-sep" />
              <button className={`pe-chip${photo.bw ? " on" : ""}`} role="switch" aria-checked={photo.bw} disabled={!editable} onClick={() => edit({ bw: !photo.bw })}>
                Noir et blanc
              </button>
              {!allDone && prev && pm && (hasMetaNew || prevNew.length > 0) && (
                <span className="at-tb-end at-carry-tb" role="status">
                  <span className="at-meta" title={carryText}>{carryText}</span>
                  <button className="btn at-tb-btn" disabled={!editable} onClick={allPrev} title="Date, lieu et tags de la précédente (raccourci P)">
                    Reprendre de la précédente
                  </button>
                </span>
              )}
              {allDone && (
                <a className="btn at-tb-btn at-tb-end" href={href({ name: "atelier-edit", id })} title="Toutes les photos du groupe sont validées" onClick={leave({ name: "atelier-edit", id })}>
                  Groupe validé : groupes du lot →
                </a>
              )}
            </div>

            <div className="at-vimage">
              <CropTool
                src={atelier.image(photo.id, photo.raw)}
                rotate={photo.rotate}
                flip={photo.flip}
                bw={photo.bw}
                corners={photo.corners}
                locked={!!photo.crop_ratio}
                onChange={editable ? (corners) => edit({ corners }) : undefined}
                onSize={(s) => setNatural({ id: photo.id, size: s })}
              />
              <button className="at-nav prev" aria-label="Photo précédente" onClick={() => step(-1)} disabled={pos === 0}>‹</button>
              <button className="at-nav next" aria-label="Photo suivante sans la valider" onClick={() => step(1)} disabled={pos === kept.length - 1}>›</button>
            </div>
            <div className="at-keys" aria-label="Aide du cadre et raccourcis clavier">
              <span className="at-keys-hint">
                {photo.crop_ratio
                  ? "Glisser le cadre pour le déplacer ; un coin ou la molette pour l'agrandir ou le réduire ; Maj + molette pour le faire tourner."
                  : photo.corners
                    ? "Déplacez les coins sur les bords de la photo (ou au clavier) ; Maj + molette pour faire tourner le cadre."
                    : "Image entière : déplacez un coin pour recadrer."}
                {Math.abs(tiltDeg) >= 0.05 && (
                  <>
                    {" "}Inclinaison : {tiltDeg.toFixed(1).replace(".", ",")}°{" "}
                    <button className="btn small" disabled={!editable} onClick={() => edit({ corners: straighten(photo.corners!, photo.rotate, size!) })}>
                      Redresser
                    </button>
                  </>
                )}
              </span>
              <span><kbd>Entrée</kbd> valider, suivante</span>
              <span><kbd>X</kbd> mettre de côté</span>
              <span><kbd>← →</kbd> naviguer</span>
              <span><kbd>B</kbd> noir et blanc</span>
              <span><kbd>T</kbd> tag</span>
              <span><kbd>P</kbd> reprendre de la précédente</span>
            </div>
            <div className="at-strip">
              {strip.map((p, k) => (
                <Fragment key={p.id}>
                {photo.kind === "phone" && (k === 0 || strip[k - 1].taken?.slice(0, 10) !== p.taken?.slice(0, 10)) && (
                  <span className="at-strip-day">{shortDay(p.taken)}</span>
                )}
                <button
                  className={`at-thumb${p.id === photo.id ? " on" : ""}`}
                  onClick={() => go(list.indexOf(p))}
                  aria-label={`Photo ${kept.indexOf(p) + 1}, ${STATE_LABEL[p.state].toLowerCase()}`}
                  aria-current={p.id === photo.id ? "true" : undefined}
                >
                  <TileImage photo={p} />
                  {p.state === "checked" && <span className="badge ok" aria-hidden="true">✓</span>}
                </button>
                </Fragment>
              ))}
            </div>
          </section>

          <aside className="at-vside" aria-label="Informations et réglages de la photo">
            {photo.error && <p className="error">JSON illisible, à corriger à la main : {photo.error}</p>}
            {error && <p className="error">{error}</p>}

            {photo.kind === "phone" ? (
              <PhoneExif key={`exif-${photo.id}`} photo={photo} disabled={!editable} asIs={copiesAsIs(photo)} onSave={(patch) => edit(patch)} />
            ) : (
              <PhotoMeta
                key={`${photo.id}-${photo.date}-${photo.place}-${photo.geo?.lat}-${photo.group?.date}-${photo.group?.place}`}
                photo={photo}
                disabled={!editable}
                onSave={(patch) => edit(patch)}
              />
            )}

            <Description key={photo.id} value={photo.description} disabled={!editable} onChange={(description) => edit({ description })} />

            <div className="at-block">
              <div className="at-row">
                <h2>Tags</h2>
                <div className="at-grow" />
                {prevNew.length > 0 && (
                  <button className="btn small" disabled={!editable} onClick={samePrev} title={prevNew.map((t) => t.name).join(", ")}>
                    Mêmes tags que la précédente
                  </button>
                )}
              </div>
              <TagZone id="photo" value={photo.tags} onChange={setTags} known={known} inherited={sharedMeta(photo).tags} disabled={!editable} input={tagInput} />
              {photo.group && sharedMeta(photo).tags.length > 0 && (
                <span className="at-meta">
                  {photo.inherited?.tags.length ? "Tags grisés : gardés de son ancien groupe." : `Tags grisés : ceux du groupe « ${photo.group.name} », appliqués à toutes ses photos.`}
                </span>
              )}
            </div>

            {photo.has_raw && (
              <div className="at-block">
                <h2>Fichier et développement</h2>
                {photo.has_jpeg && (
                  <div className="seg" role="radiogroup" aria-label="Fichier utilisé">
                    {(["jpeg", "raw"] as const).map((v) => (
                      <label key={v} className={source === v ? "on" : ""} title={v === "jpeg" ? "Le JPEG de l'appareil" : "Le RAW, développé ici"}>
                        <input type="radio" name="source" checked={source === v} disabled={!editable} onChange={() => edit({ source: v })} />
                        {v === "jpeg" ? "JPEG" : "RAW"}
                      </label>
                    ))}
                  </div>
                )}
                {source === "raw" ? (
                  <>
                    <div className="seg" role="radiogroup" aria-label="Balance des blancs">
                      {WBS.map((w) => (
                        <label key={w.value} className={(photo.raw.wb ?? "camera") === w.value ? "on" : ""} title={w.title}>
                          <input type="radio" name="wb" checked={(photo.raw.wb ?? "camera") === w.value} disabled={!editable} onChange={() => edit({ raw: { ...photo.raw, wb: w.value === "camera" ? undefined : w.value } })} />
                          {w.label}
                        </label>
                      ))}
                    </div>
                    <label className="at-slider">
                      <span>Exposition <output>{fmtEv(photo.raw.exposure ?? 0)}</output></span>
                      <input
                        type="range"
                        min={-3}
                        max={3}
                        step={0.25}
                        value={photo.raw.exposure ?? 0}
                        disabled={!editable}
                        aria-label="Exposition (EV)"
                        onChange={(e) => edit({ raw: { ...photo.raw, exposure: Number(e.target.value) || undefined } })}
                      />
                    </label>
                    {(photo.raw.wb || photo.raw.exposure) && (
                      <button className="btn small" disabled={!editable} onClick={() => edit({ raw: {} })}>
                        Réglages d'origine
                      </button>
                    )}
                  </>
                ) : (
                  <span className="at-meta">Le RAW ({photo.files.find((f) => /\.(dng|cr2|cr3|nef|arw|orf|rw2)$/i.test(f))}) reste dans l'archive.</span>
                )}
              </div>
            )}

            <div className="at-grow" />
            <div className="pe-actions">
              <span className="pe-hint">Les réglages sont enregistrés au fil de l'eau ; l'original reste dans la boîte d'arrivée archivée.</span>
              <div className="pe-buttons">
                <button className="btn" disabled={!editable} onClick={putAside}>Mettre de côté</button>
                <button className="btn primary at-next" disabled={!editable} onClick={validate}>
                  {pos < kept.length - 1 ? "Valider, suivante →" : photo.state === "checked" ? "Validée" : "Valider"}
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
      {resetting && (
        <ResetDialog name={group.name} checked={checked} busy={resetting.busy} error={resetting.error} onClose={() => setResetting(null)} onConfirm={reset} />
      )}
      {preview !== null && <Result src={atelier.rendered(photo.id, preview)} name={photo.name} onClose={() => setPreview(null)} />}
    </>
  );
}

/** Date, lieu et position effectifs d'une photo : les siens, sinon ceux de son groupe. */
const effMeta = (p: AtelierPhoto) => {
  const shared = sharedMeta(p);
  return { date: p.date ?? shared.date, place: p.place ?? shared.place, geo: p.place ? p.geo : shared.geo };
};

/** Description : brouillon local (le serveur retire les espaces), envoyé au fil de la frappe. */
function Description(p: { value: string | null; disabled: boolean; onChange: (v: string | null) => void }) {
  const [draft, setDraft] = useState(p.value ?? "");
  return (
    <label className="at-block">
      <h2>Description</h2>
      <textarea
        className="at-input"
        rows={2}
        placeholder="Facultatif"
        value={draft}
        disabled={p.disabled}
        onChange={(e) => {
          setDraft(e.target.value);
          p.onChange(e.target.value.trim() ? e.target.value : null);
        }}
        onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
      />
    </label>
  );
}

/** Cadre transposé (u, v) → (v, u) dans le repère affiché, coins remis dans l'ordre HG HD BD BG. */
function transpose(f: NonNullable<Carry["frame"]>): NonNullable<Carry["frame"]> {
  const t = ([u, v]: Point): Point => [v, u];
  const view = f.view ? [f.view[0], f.view[3], f.view[2], f.view[1]].map(t) : null;
  return {
    view,
    zone: { left: f.zone.top, right: f.zone.bottom, top: f.zone.left, bottom: f.zone.right },
    portrait: !f.portrait,
    image: !f.image,
  };
}
