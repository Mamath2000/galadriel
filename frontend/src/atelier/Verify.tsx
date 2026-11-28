import { useCallback, useEffect, useRef, useState } from "react";
import { CATEGORIES, fmt, type TagCategory, type TagRef } from "../library/api";
import { knownCategory, useKnownTags, type KnownTag } from "../library/tags";
import { href } from "../router";
import { atelier, STATE_LABEL, type AtelierPhoto, type CropRatio, type DetectMode, type PhotoPatch, type Point } from "./api";
import "./atelier.css";
import { CropTool } from "./CropTool";
import { fixedFrame, framePortrait, hasRatio } from "./crop";
import { LotHead, TileImage, useLot } from "./Mosaic";
import { useSaver } from "./saver";
import { Steps } from "./Steps";

const MODES: { value: DetectMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "paper", label: "Tirage" },
  { value: "slide", label: "Diapo" },
];
const FRAMES: { value: CropRatio | null; label: string; title: string }[] = [
  { value: null, label: "Libre", title: "4 coins libres" },
  { value: "1:1", label: "1:1", title: "Carré" },
  { value: "4:3", label: "4:3", title: "Classique" },
  { value: "3:2", label: "3:2", title: "Tirage 10×15" },
  { value: "16:9", label: "16:9", title: "Panoramique" },
];
const STRIP = 6; // vignettes de part et d'autre de la photo courante

/** Atelier, étape 3 : photo par photo, dans l'ordre du lot (étape Trier) — recadrage, noir et blanc, tags,
 * description. « Valider, suivante » rend la photo vérifiée : seules les vérifiées se regroupent. */
export function Verify({ id, n }: { id: string; n?: number }) {
  const { lot, list, setList, error, setError, put } = useLot(id);
  const [idx, setIdx] = useState<number | null>(null); // rang dans le lot
  const [natural, setNatural] = useState<{ id: string; size: [number, number] } | null>(null);
  const detected = useRef(new Map<string, Point[] | null>()); // bords détectés (cette session)
  const lastRatio = useRef<CropRatio | null>(null); // dernier cadre fixe choisi, repris sur les photos suivantes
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

  const go = useCallback(
    (i: number | undefined) => {
      if (i === undefined || !list?.[i]) return;
      saver.flush();
      setIdx(i);
      history.replaceState(null, "", href({ name: "atelier-edit", id, n: i }));
    },
    [list, saver, id],
  );
  const step = (d: -1 | 1) => go(keptIdx[pos + d]);

  // Cadre fixe pour la photo courante (sa taille d'origine est connue une fois l'image chargée).
  const frame = useCallback(
    (ratio: CropRatio, reference: Point[] | null, portrait?: boolean) => (size ? fixedFrame(reference, photo!.rotate, ratio, size, portrait) : undefined),
    [size, photo],
  );

  // Photo jamais recadrée : bords détectés une fois ; cadre fixe repris de la photo précédente le cas échéant.
  useEffect(() => {
    if (!photo || photo.error || photo.state === "discarded" || photo.corners || detected.current.has(photo.id)) return;
    detected.current.set(photo.id, null);
    const ratio = photo.crop_ratio ?? lastRatio.current;
    if (ratio && !photo.crop_ratio) edit({ crop_ratio: ratio });
    atelier
      .detect(photo.id, photo.detect_mode)
      .then(({ corners }) => {
        detected.current.set(photo.id, corners);
        if (!ratio && corners) {
          put(photo.id, { corners });
          saver.queue(photo.id, { corners });
        } else if (ratio && size) {
          const c = fixedFrame(corners, photo.rotate, ratio, size);
          put(photo.id, { corners: c });
          saver.queue(photo.id, { corners: c });
        }
      })
      .catch(() => {});
  }, [photo, edit, put, saver, size]);

  // Cadre fixe qui n'a pas (ou plus) sa proportion : refait dans les bords détectés ou le cadre actuel.
  useEffect(() => {
    if (!photo?.crop_ratio || !size || photo.error) return;
    if (hasRatio(photo.corners, photo.rotate, photo.crop_ratio, size)) return;
    const c = fixedFrame(detected.current.get(photo.id) ?? photo.corners, photo.rotate, photo.crop_ratio, size);
    put(photo.id, { corners: c });
    saver.queue(photo.id, { corners: c });
  }, [photo, size, put, saver]);

  // Image suivante chargée à l'avance.
  useEffect(() => {
    const next = list?.[keptIdx[pos + 1]];
    if (next) new Image().src = atelier.image(next.id);
  }, [list, pos, keptIdx]);

  const chooseFrame = (ratio: CropRatio | null) => {
    if (!photo) return;
    lastRatio.current = ratio;
    if (!ratio) return edit({ crop_ratio: null });
    const c = frame(ratio, detected.current.get(photo.id) ?? photo.corners);
    edit(c === undefined ? { crop_ratio: ratio } : { crop_ratio: ratio, corners: c });
  };
  const turnFrame = () => {
    if (!photo?.crop_ratio || !size) return;
    const c = frame(photo.crop_ratio, detected.current.get(photo.id) ?? null, !framePortrait(photo.corners, photo.rotate, size));
    if (c !== undefined) edit({ corners: c });
  };
  const detect = async (mode?: DetectMode) => {
    if (!photo || photo.error) return;
    try {
      const { corners } = await atelier.detect(photo.id, mode ?? photo.detect_mode);
      detected.current.set(photo.id, corners);
      const c = photo.crop_ratio ? frame(photo.crop_ratio, corners) : corners;
      edit({ corners: c === undefined ? corners : c, ...(mode ? { detect_mode: mode } : {}) });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const addTags = useCallback(
    (tags: TagRef[]) => {
      if (!photo) return;
      const have = new Set(photo.tags.map((t) => t.name.toLowerCase()));
      const add = tags.filter((t) => !have.has(t.name.toLowerCase()));
      if (add.length) edit({ tags: [...photo.tags, ...add] });
    },
    [photo, edit],
  );
  const samePrev = () => prev && addTags(prev.tags);

  const validate = () => {
    if (!photo || photo.error) return;
    if (photo.state !== "checked") edit({ state: "checked" });
    if (pos < keptIdx.length - 1) step(1);
    else saver.flush();
  };
  const putAside = () => {
    if (!photo || photo.error) return;
    edit({ state: "discarded" });
    const next = keptIdx[pos + 1] ?? keptIdx[pos - 1];
    if (next !== undefined) go(next);
    else setList((l) => l && [...l]);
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
  const validated = kept.filter((p) => p.state === "checked").length;
  const allDone = validated === kept.length;
  const strip = kept.slice(Math.max(0, pos - STRIP), pos + STRIP + 1);

  return (
    <>
      <Steps current="edit" lotId={id} version={validated} />
      <div className="at-verify">
        <LotHead lot={lot} meta={`Photo ${pos + 1} sur ${kept.length} · ${fmt(validated)} validée(s) · ${photo.files.join(" + ")}`} save={saver.label} />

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
                  ? "Glissez le cadre pour le déplacer, un coin pour l'agrandir ou le réduire. La proportion suit le sens de la photo."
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
                <button
                  className="btn small"
                  disabled={!editable || (!photo.corners && !photo.crop_ratio)}
                  onClick={() => {
                    lastRatio.current = null;
                    edit({ corners: null, crop_ratio: null });
                  }}
                >
                  Image entière
                </button>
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

            <TagsBlock photo={photo} prev={prev} known={known} input={tagInput} disabled={!editable} onAdd={addTags} onSet={(tags) => edit({ tags })} onSamePrev={samePrev} />

            <Description key={photo.id} value={photo.description} disabled={!editable} onChange={(description) => edit({ description })} />

            <div className="at-note">
              Date et lieu viennent du groupe, à l'étape <a href={href({ name: "atelier-group" })}>Regrouper</a>.
              {photo.group && <> Groupe : <strong>{photo.group.name}</strong>.</>}
            </div>

            {allDone && (
              <div className="at-report" role="status">
                <div className="at-grow">
                  <strong>Lot retouché.</strong>
                  <span>Les {fmt(kept.length)} photos gardées sont validées.</span>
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

/** Tags de la photo : appliqués (retirables), suggestions de la catégorie choisie, saisie d'un nouveau tag. */
function TagsBlock(p: {
  photo: AtelierPhoto;
  prev?: AtelierPhoto;
  known: KnownTag[];
  input: React.RefObject<HTMLInputElement>;
  disabled: boolean;
  onAdd: (tags: TagRef[]) => void;
  onSet: (tags: TagRef[]) => void;
  onSamePrev: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TagCategory>("theme");
  const have = new Set(p.photo.tags.map((t) => t.name.toLowerCase()));
  const suggestions = p.known.filter((t) => t.category === category && !have.has(t.name.toLowerCase())).slice(0, 40);
  const valid = name.trim().length > 0 && !/[|,]/.test(name);
  const prevTags = p.prev?.tags.filter((t) => !have.has(t.name.toLowerCase())) ?? [];

  return (
    <section className="at-block" aria-label="Tags de la photo">
      <span className="at-label">Tags</span>
      <div className="at-tags">
        {p.photo.tags.length ? (
          p.photo.tags.map((t) => (
            <span key={t.name} className="tag" title={CATEGORIES.find((c) => c.value === t.category)?.label}>
              {t.name}
              <button aria-label={`Retirer le tag ${t.name}`} disabled={p.disabled} onClick={() => p.onSet(p.photo.tags.filter((x) => x !== t))}>×</button>
            </span>
          ))
        ) : (
          <span className="at-meta">Aucun tag</span>
        )}
      </div>
      {prevTags.length > 0 && (
        <button className="btn small at-same" disabled={p.disabled} onClick={p.onSamePrev}>
          Mêmes tags que la précédente ({prevTags.map((t) => t.name).join(", ")})
        </button>
      )}
      <div className="seg" role="radiogroup" aria-label="Catégorie">
        {CATEGORIES.map((c) => (
          <label key={c.value} className={category === c.value ? "on" : ""}>
            <input type="radio" name="tag-category" checked={category === c.value} onChange={() => setCategory(c.value)} />
            {c.label}
          </label>
        ))}
      </div>
      <form
        className="at-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid || p.disabled) return;
          p.onAdd([{ name: name.trim(), category: knownCategory(p.known, name) ?? category }]);
          setName("");
        }}
      >
        <input
          ref={p.input}
          className="at-input at-grow"
          aria-label="Nouveau tag"
          placeholder={`Ajouter (${CATEGORIES.find((c) => c.value === category)?.label.toLowerCase()})…`}
          list="at-known-tags"
          value={name}
          maxLength={100}
          autoComplete="off"
          disabled={p.disabled}
          onChange={(e) => {
            setName(e.target.value);
            const c = knownCategory(p.known, e.target.value);
            if (c) setCategory(c);
          }}
          onKeyDown={(e) => e.key === "Escape" && e.currentTarget.blur()}
        />
        <datalist id="at-known-tags">
          {p.known.map((t) => <option key={t.name} value={t.name} />)}
        </datalist>
      </form>
      {name && !valid && <span className="error">Pas de « | » ni de « , » dans un tag.</span>}
      {suggestions.length > 0 && (
        <div className="at-tags at-suggest">
          {suggestions.map((t) => (
            <button key={t.name} className="tag add" disabled={p.disabled} onClick={() => p.onAdd([{ name: t.name, category: t.category }])}>
              + {t.name}
            </button>
          ))}
        </div>
      )}
    </section>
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
