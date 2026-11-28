import { useCallback, useEffect, useRef, useState } from "react";
import type { TagRef } from "../library/api";
import { useKnownTags } from "../library/tags";
import { href } from "../router";
import { atelier, STATE_LABEL, type AtelierPhoto, type CropRatio, type DetectMode, type PhotoPatch, type Point } from "./api";
import "./atelier.css";
import { CropTool } from "./CropTool";
import { fixedFrame, frameAt, framePortrait, hasRatio, INSET, viewRect, type Rect } from "./crop";
import { LotHead, TileImage, useLot } from "./Mosaic";
import { useSaver } from "./saver";
import { Steps } from "./Steps";
import { TagZone } from "./TagZone";

const MODES: { value: DetectMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "paper", label: "Tirage" },
  { value: "slide", label: "Diapo" },
];
const FRAMES: { value: CropRatio | null; label: string; title: string }[] = [
  { value: "3:2", label: "3:2", title: "Tirage 10×15" },
  { value: "4:3", label: "4:3", title: "Classique" },
  { value: "1:1", label: "1:1", title: "Carré" },
  { value: "16:9", label: "16:9", title: "Panoramique" },
  { value: null, label: "Libre", title: "4 coins libres" },
];
const DEFAULT_RATIO: CropRatio = "3:2";
const FRAME_KEY = "galadriel.atelier.frame";
const STRIP = 6; // vignettes de part et d'autre de la photo courante

/** Réglages repris d'une photo à la suivante (photo jamais recadrée). */
interface Carry {
  ratio: CropRatio | null;
  mode: DetectMode;
  bw: boolean;
  zone: Rect | null; // cadre précédent, repère affiché
  portrait: boolean | null;
}

function savedRatio(): CropRatio | null {
  try {
    const v = localStorage.getItem(FRAME_KEY);
    return v === "free" ? null : FRAMES.some((f) => f.value === v) ? (v as CropRatio) : DEFAULT_RATIO;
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

/** Atelier, étape 3 : photo par photo, dans l'ordre du lot (étape Trier) — cadre, couleurs, description, tags.
 * « Valider, suivante » rend la photo vérifiée : seules les vérifiées se regroupent. Les réglages (forme et place du
 * cadre, support, noir et blanc) passent à la photo suivante quand elle n'a jamais été recadrée. */
export function Verify({ id, n }: { id: string; n?: number }) {
  const { lot, list, error, setError, put } = useLot(id);
  const [idx, setIdx] = useState<number | null>(null); // rang dans le lot
  const [natural, setNatural] = useState<{ id: string; size: [number, number] } | null>(null);
  const detected = useRef(new Map<string, Point[] | null>()); // bords détectés (cette session)
  const carry = useRef<Carry>({ ratio: savedRatio(), mode: "auto", bw: false, zone: null, portrait: null });
  const tagInput = useRef<HTMLInputElement>(null);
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
    c.mode = photo.detect_mode;
    c.bw = photo.bw;
    if (photo.crop_ratio && photo.corners && size) {
      c.zone = viewRect(photo.corners, photo.rotate);
      c.portrait = framePortrait(photo.corners, photo.rotate, size);
    }
  }, [photo, size]);

  const go = useCallback(
    (i: number | undefined) => {
      if (i === undefined || !list?.[i]) return;
      remember();
      saver.flush();
      setIdx(i);
      history.replaceState(null, "", href({ name: "atelier-edit", id, n: i }));
    },
    [list, saver, id, remember],
  );
  const step = (d: -1 | 1) => go(keptIdx[pos + d]);

  // Photo jamais recadrée (image chargée) : réglages repris de la précédente, bords détectés, cadre placé dedans avec
  // une marge ; rien de détecté : cadre à la place du précédent.
  useEffect(() => {
    if (!photo || !size || photo.error || photo.state === "discarded" || photo.corners || detected.current.has(photo.id)) return;
    detected.current.set(photo.id, null);
    const c = carry.current;
    const ratio = photo.crop_ratio ?? c.ratio;
    const base: PhotoPatch = {};
    if (ratio !== photo.crop_ratio) base.crop_ratio = ratio;
    if (c.mode !== photo.detect_mode) base.detect_mode = c.mode;
    if (c.bw !== photo.bw) base.bw = c.bw;
    const apply = (patch: PhotoPatch) => {
      put(photo.id, patch);
      saver.queue(photo.id, patch);
    };
    if (Object.keys(base).length) apply(base);
    atelier
      .detect(photo.id, base.detect_mode ?? photo.detect_mode)
      .then(({ corners }) => {
        detected.current.set(photo.id, corners);
        if (!ratio) return corners && apply({ corners });
        if (corners) apply({ corners: fixedFrame(corners, photo.rotate, ratio, size, undefined, INSET) });
        else if (c.zone && c.portrait !== null) apply({ corners: frameAt(c.zone, photo.rotate, ratio, size, c.portrait) });
        else apply({ corners: fixedFrame(null, photo.rotate, ratio, size, undefined, INSET) });
      })
      .catch(() => {});
  }, [photo, size, put, saver]);

  // Cadre fixe qui n'a pas (ou plus) sa proportion : refait dans les bords détectés ou le cadre actuel.
  useEffect(() => {
    if (!photo?.crop_ratio || !photo.corners || !size || photo.error) return;
    if (hasRatio(photo.corners, photo.rotate, photo.crop_ratio, size)) return;
    const d = detected.current.get(photo.id);
    edit({ corners: fixedFrame(d ?? photo.corners, photo.rotate, photo.crop_ratio, size, undefined, d ? INSET : 0) });
  }, [photo, size, edit]);

  // Image suivante chargée à l'avance.
  useEffect(() => {
    const next = list?.[keptIdx[pos + 1]];
    if (next) new Image().src = atelier.image(next.id);
  }, [list, pos, keptIdx]);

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
  const detect = async (mode?: DetectMode) => {
    if (!photo || photo.error) return;
    try {
      const { corners } = await atelier.detect(photo.id, mode ?? photo.detect_mode);
      detected.current.set(photo.id, corners);
      const framed = photo.crop_ratio && size && corners ? fixedFrame(corners, photo.rotate, photo.crop_ratio, size, undefined, INSET) : corners;
      edit({ ...(corners ? { corners: framed } : {}), ...(mode ? { detect_mode: mode } : {}) });
      if (!corners) setError("Aucun bord net trouvé : placez le cadre à la main.");
      else setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const setTags = (tags: TagRef[]) => edit({ tags });
  const samePrev = () => {
    if (!photo || !prev) return;
    const add = prev.tags.filter((t) => !photo.tags.some((x) => x.name.toLowerCase() === t.name.toLowerCase()));
    if (add.length) setTags([...photo.tags, ...add]);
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
  const putAside = () => {
    if (!photo || photo.error) return;
    edit({ state: "discarded" });
    go(keptIdx[pos + 1] ?? keptIdx[pos - 1]);
  };

  // Raccourcis : ignorés dans un champ de saisie et avec Ctrl / Alt / Cmd.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, button, [contenteditable]")) return;
      const k = e.key;
      if (k === "ArrowLeft") step(-1);
      else if (k === "ArrowRight") step(1);
      else if (k === "Enter") validate();
      else if (k === "x" || k === "X") putAside();
      else if ((k === "b" || k === "B") && photo) edit({ bw: !photo.bw });
      else if (k === "t" || k === "T") tagInput.current?.focus();
      else if (k === "p" || k === "P") samePrev();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });

  if (error && !list) return <><Steps current="edit" lotId={id} /><main className="page"><p className="error">{error}</p></main></>;
  if (!list || !lot) return <Steps current="edit" lotId={id} />;
  if (!photo || photo.state === "discarded")
    return (
      <>
        <Steps current="edit" lotId={id} />
        <main className="page">
          <div className="notice">
            Aucune photo à retoucher dans ce lot. <a href={href({ name: "atelier-lot", id })}>Trier le lot</a>
          </div>
        </main>
      </>
    );

  const kept = keptIdx.map((i) => list[i]);
  const allDone = kept.every((p) => p.state === "checked");
  const strip = kept.slice(Math.max(0, pos - STRIP), pos + STRIP + 1);
  const prevNew = prev?.tags.filter((t) => !photo.tags.some((x) => x.name.toLowerCase() === t.name.toLowerCase())) ?? [];

  return (
    <>
      <Steps current="edit" lotId={id} version={kept.filter((p) => p.state === "checked").length} />
      <div className="at-verify">
        <LotHead lot={lot} meta={photo.files.join(" + ")} save={saver.label} />

        <div className="at-vbody">
          <section className="at-vmain" aria-label="Recadrage">
            <div className="at-vimage">
              <CropTool
                src={atelier.image(photo.id)}
                rotate={photo.rotate}
                bw={photo.bw}
                corners={photo.corners}
                locked={!!photo.crop_ratio}
                onChange={editable ? (corners) => edit({ corners }) : undefined}
                onSize={(s) => setNatural({ id: photo.id, size: s })}
              />
              <button className="at-nav prev" aria-label="Photo précédente" onClick={() => step(-1)} disabled={pos === 0}>‹</button>
              <button className="at-nav next" aria-label="Photo suivante sans la valider" onClick={() => step(1)} disabled={pos === kept.length - 1}>›</button>
            </div>
            <div className="at-keys" aria-label="Raccourcis clavier">
              <span><kbd>Entrée</kbd> valider, suivante</span>
              <span><kbd>X</kbd> mettre de côté</span>
              <span><kbd>← →</kbd> naviguer</span>
              <span><kbd>B</kbd> noir et blanc</span>
              <span><kbd>T</kbd> tag</span>
              <span><kbd>P</kbd> tags de la précédente</span>
            </div>
            <div className="at-strip">
              {strip.map((p) => (
                <button
                  key={p.id}
                  className={`at-thumb${p.id === photo.id ? " on" : ""}`}
                  onClick={() => go(list.indexOf(p))}
                  aria-label={`Photo ${kept.indexOf(p) + 1}, ${STATE_LABEL[p.state].toLowerCase()}`}
                  aria-current={p.id === photo.id ? "true" : undefined}
                >
                  <TileImage photo={p} />
                  {p.state === "checked" && <span className="badge ok" aria-hidden="true">✓</span>}
                </button>
              ))}
            </div>
          </section>

          <aside className="at-vside" aria-label="Réglages de la photo">
            {photo.error && <p className="error">JSON illisible, à corriger à la main : {photo.error}</p>}
            {error && <p className="error">{error}</p>}

            <div className="at-block">
              <div className="at-row">
                <span className="at-label">Cadre</span>
                <div className="at-grow" />
                {photo.crop_ratio && (
                  <button className="btn small" disabled={!editable || !size} onClick={turnFrame} title="Passer le cadre en portrait ou en paysage">
                    ⟲ Pivoter le cadre
                  </button>
                )}
              </div>
              <div className="seg at-frames" role="radiogroup" aria-label="Forme du cadre">
                {FRAMES.map((f) => (
                  <label key={f.label} className={(photo.crop_ratio ?? null) === f.value ? "on" : ""} title={f.title}>
                    <input type="radio" name="frame" checked={(photo.crop_ratio ?? null) === f.value} disabled={!editable} onChange={() => chooseFrame(f.value)} />
                    {f.label}
                  </label>
                ))}
              </div>
              <span className="at-meta">
                {photo.crop_ratio
                  ? "Glisser le cadre pour le déplacer ; un coin ou la molette pour l'agrandir ou le réduire."
                  : photo.corners
                    ? "Déplacez les coins sur les bords de la photo (ou au clavier)."
                    : "Image entière : déplacez un coin pour recadrer."}
              </span>
              <div className="at-row">
                <div className="seg" role="radiogroup" aria-label="Support, pour la détection des bords">
                  {MODES.map((m) => (
                    <label key={m.value} className={photo.detect_mode === m.value ? "on" : ""}>
                      <input type="radio" name="mode" checked={photo.detect_mode === m.value} disabled={!editable} onChange={() => detect(m.value)} />
                      {m.label}
                    </label>
                  ))}
                </div>
                <button className="btn small" disabled={!editable} onClick={() => detect()}>Détecter</button>
                <button className="btn small" disabled={!editable || !photo.corners} onClick={() => edit({ corners: null })}>Image entière</button>
              </div>
            </div>

            <div className="at-block">
              <span className="at-label">Couleurs</span>
              <div className="at-row">
                <button className={`btn at-bw${photo.bw ? " on" : ""}`} role="switch" aria-checked={photo.bw} disabled={!editable} onClick={() => edit({ bw: !photo.bw })}>
                  Noir et blanc
                </button>
              </div>
            </div>

            <Description key={photo.id} value={photo.description} disabled={!editable} onChange={(description) => edit({ description })} />

            <div className="at-block">
              <div className="at-row">
                <span className="at-label">Tags</span>
                <div className="at-grow" />
                {prevNew.length > 0 && (
                  <button className="btn small" disabled={!editable} onClick={samePrev} title={prevNew.map((t) => t.name).join(", ")}>
                    Mêmes tags que la précédente
                  </button>
                )}
              </div>
              <TagZone id="photo" value={photo.tags} onChange={setTags} known={known} inherited={photo.group?.tags} disabled={!editable} input={tagInput} />
              {photo.group && <span className="at-meta">Tags grisés : ceux du groupe « {photo.group.name} », appliqués à toutes ses photos.</span>}
            </div>

            {allDone && (
              <div className="at-report" role="status">
                <div className="at-grow">
                  <strong>Lot retouché : toutes les photos sont validées.</strong>
                </div>
                <a className="btn primary" href={href({ name: "atelier-group" })} onClick={() => void saver.flush()}>Regrouper →</a>
              </div>
            )}

            <div className="at-grow" />
            <div className="at-row">
              <button className="btn" disabled={!editable} onClick={putAside}>Mettre de côté</button>
              <button className="btn primary at-next" disabled={!editable} onClick={validate}>
                {pos < kept.length - 1 ? "Valider, suivante →" : photo.state === "checked" ? "Validée" : "Valider"}
              </button>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}

/** Description : brouillon local (le serveur retire les espaces), envoyé au fil de la frappe. */
function Description(p: { value: string | null; disabled: boolean; onChange: (v: string | null) => void }) {
  const [draft, setDraft] = useState(p.value ?? "");
  return (
    <label className="at-block">
      <span className="at-label">Description</span>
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
