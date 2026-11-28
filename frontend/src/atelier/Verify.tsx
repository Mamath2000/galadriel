import { useCallback, useEffect, useRef, useState } from "react";
import { CATEGORIES, fmt, type TagCategory, type TagRef } from "../library/api";
import { knownCategory, useKnownTags } from "../library/tags";
import { href } from "../router";
import { atelier, STATE_LABEL, type AtelierPhoto, type DetectMode, type LotSummary, type PhotoPatch, type PhotoState } from "./api";
import { CropTool } from "./CropTool";
import "./atelier.css";

const MODES: { value: DetectMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "paper", label: "Tirage" },
  { value: "slide", label: "Diapo" },
];
const STRIP = 6; // vignettes de part et d'autre de la photo courante

type SaveStatus = "idle" | "saving" | "saved" | "error";

/** Enregistrement au fil de l'eau : modifications regroupées par photo, envoyées 400 ms après la dernière
 * (ou tout de suite avant de changer de photo), dans l'ordre. La réponse du serveur fait foi, sauf pour les
 * champs modifiés depuis l'envoi. */
function useSaver(onSaved: (p: AtelierPhoto, stillPending: PhotoPatch | undefined) => void) {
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
      timer.current = window.setTimeout(flush, 400);
    },
    [flush],
  );

  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      flush();
    };
  }, [flush]);

  return { queue, flush, status, error };
}

/** Atelier, écran 2 : vérifier un lot photo par photo (recadrage, rotation, noir et blanc, tags, description). */
export function Verify({ id, n }: { id: string; n?: number }) {
  const [lot, setLot] = useState<LotSummary | null>(null);
  const [list, setList] = useState<AtelierPhoto[] | null>(null);
  const [idx, setIdx] = useState(n ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const detected = useRef(new Set<string>()); // détection automatique déjà tentée dans cette session
  const tagInput = useRef<HTMLInputElement>(null);
  const known = useKnownTags(true);

  const saver = useSaver(
    useCallback((p: AtelierPhoto, still: PhotoPatch | undefined) => {
      setList((l) => l && l.map((x) => (x.id === p.id ? { ...p, ...still } : x)));
    }, []),
  );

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const photo = list?.[idx];
  const editable = !!photo && !photo.error;

  const edit = useCallback(
    (patch: PhotoPatch) => {
      if (!photo || photo.error) return;
      setList((l) => l && l.map((x) => (x.id === photo.id ? { ...x, ...patch } : x)));
      saver.queue(photo.id, patch);
    },
    [photo, saver],
  );

  const go = useCallback(
    (i: number) => {
      if (!list?.length) return;
      saver.flush();
      const next = Math.min(Math.max(0, i), list.length - 1);
      setIdx(next);
      setDone(false);
      history.replaceState(null, "", href({ name: "atelier-lot", id, n: next }));
    },
    [list, saver, id],
  );

  // Vérifiée / écartée, puis la suivante ; après la dernière, la première encore à vérifier.
  const mark = useCallback(
    (state: PhotoState) => {
      if (!list || !photo || photo.error) return;
      edit({ state });
      if (idx < list.length - 1) return go(idx + 1);
      const todo = list.findIndex((p, i) => i !== idx && p.state === "todo");
      if (todo >= 0) go(todo);
      else {
        saver.flush();
        setDone(true);
      }
    },
    [list, photo, idx, edit, go, saver],
  );

  const detect = useCallback(
    async (mode?: DetectMode) => {
      if (!photo || photo.error) return;
      try {
        const { corners } = await atelier.detect(photo.id, mode ?? photo.detect_mode);
        edit({ corners, ...(mode ? { detect_mode: mode } : {}) });
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [photo, edit],
  );

  // Photo à vérifier jamais recadrée : détection automatique, une fois.
  useEffect(() => {
    if (!photo || photo.error || photo.state !== "todo" || photo.corners || detected.current.has(photo.id)) return;
    detected.current.add(photo.id);
    atelier
      .detect(photo.id, photo.detect_mode)
      .then(({ corners }) => {
        if (corners) {
          setList((l) => l && l.map((x) => (x.id === photo.id && !x.corners ? { ...x, corners } : x)));
          saver.queue(photo.id, { corners });
        }
      })
      .catch(() => {});
  }, [photo, saver]);

  // Image suivante chargée à l'avance : « Suivante » s'affiche sans attendre.
  useEffect(() => {
    const next = list?.[idx + 1];
    if (next) new Image().src = atelier.image(next.id);
  }, [list, idx]);

  const prev = idx > 0 ? list?.[idx - 1] : undefined;
  const addTags = useCallback(
    (tags: TagRef[]) => {
      if (!photo) return;
      const have = new Set(photo.tags.map((t) => t.name.toLowerCase()));
      const add = tags.filter((t) => !have.has(t.name.toLowerCase()));
      if (add.length) edit({ tags: [...photo.tags, ...add] });
    },
    [photo, edit],
  );
  const samePrev = useCallback(() => prev && addTags(prev.tags), [prev, addTags]);

  // Raccourcis : ignorés dans un champ de saisie et avec Ctrl / Alt / Cmd.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
      const k = e.key;
      if (k === "Enter" && !t.closest("button, a")) mark("checked");
      else if (k === "ArrowLeft") go(idx - 1);
      else if (k === "ArrowRight") go(idx + 1);
      else if (k === "x" || k === "X") mark("discarded");
      else if (k === "r" && photo) edit({ rotate: (photo.rotate + 90) % 360 });
      else if (k === "R" && photo) edit({ rotate: (photo.rotate + 270) % 360 });
      else if ((k === "b" || k === "B") && photo) edit({ bw: !photo.bw });
      else if (k === "t" || k === "T") tagInput.current?.focus();
      else if (k === "p" || k === "P") samePrev();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [mark, go, idx, photo, edit, samePrev]);

  if (error && !list) return <main className="page"><p className="error">{error}</p></main>;
  if (!list || !lot) return null;
  if (!photo)
    return (
      <main className="page">
        <a className="btn" href={href({ name: "atelier" })}>← Lots</a>
        <div className="notice">Ce lot ne contient aucune photo.</div>
      </main>
    );

  const counts = { checked: 0, discarded: 0, todo: 0 };
  for (const p of list) counts[p.state]++;
  const countsLabel = `${fmt(counts.checked)} vérifiées · ${fmt(counts.discarded)} écartées · ${fmt(counts.todo)} à vérifier`;
  const strip = list.slice(Math.max(0, idx - STRIP), idx + STRIP + 1);

  return (
    <div className="at-verify">
      <header className="at-vhead">
        <a className="btn" href={href({ name: "atelier" })}>
          ← Lots
        </a>
        <div className="at-vtitle">
          <span>
            {lot.name} <span className="at-meta">· {photo.files.join(" + ")}</span>
          </span>
          <span className="at-meta">
            Photo {idx + 1} sur {list.length} · {countsLabel}
          </span>
        </div>
        <div className="at-bar thin" role="img" aria-label={countsLabel}>
          <div style={{ width: `${((counts.checked + counts.discarded) / list.length) * 100}%` }} />
        </div>
        <div className="at-grow" />
        <span className={`at-save ${saver.status}`} role="status">
          {saver.status === "saving" ? "Enregistrement…" : saver.status === "saved" ? "Enregistré" : saver.status === "error" ? saver.error : ""}
        </span>
        <span className={`at-state ${photo.state}`}>{STATE_LABEL[photo.state]}</span>
      </header>

      <div className="at-vbody">
        <section className="at-vmain" aria-label="Photo">
          <div className="at-vimage">
            <CropTool
              src={atelier.image(photo.id)}
              rotate={photo.rotate}
              bw={photo.bw}
              corners={photo.corners}
              onChange={(corners) => edit({ corners })}
            />
            <button className="at-nav prev" aria-label="Photo précédente" onClick={() => go(idx - 1)} disabled={idx === 0}>
              ‹
            </button>
            <button className="at-nav next" aria-label="Photo suivante sans la vérifier" onClick={() => go(idx + 1)} disabled={idx === list.length - 1}>
              ›
            </button>
          </div>
          <div className="at-keys" aria-label="Raccourcis clavier">
            <span><kbd>Entrée</kbd> vérifiée + suivante</span>
            <span><kbd>X</kbd> écarter</span>
            <span><kbd>← →</kbd> naviguer</span>
            <span><kbd>R</kbd> tourner (<kbd>⇧R</kbd> à gauche)</span>
            <span><kbd>B</kbd> noir et blanc</span>
            <span><kbd>T</kbd> tag</span>
            <span><kbd>P</kbd> tags de la précédente</span>
          </div>
          <div className="at-strip">
            {strip.map((p) => {
              const i = list.indexOf(p);
              return (
                <button
                  key={p.id}
                  className={`at-thumb${i === idx ? " on" : ""}`}
                  onClick={() => go(i)}
                  aria-label={`Photo ${i + 1}, ${STATE_LABEL[p.state].toLowerCase()}`}
                  aria-current={i === idx ? "true" : undefined}
                >
                  <img src={atelier.thumb(p.id)} alt="" loading="lazy" style={{ filter: p.bw ? "grayscale(1)" : undefined, transform: `rotate(${p.rotate}deg)` }} />
                  {p.state === "checked" && <span className="badge ok" aria-hidden="true">✓</span>}
                  {p.state === "discarded" && <span className="badge out" aria-hidden="true">×</span>}
                </button>
              );
            })}
          </div>
        </section>

        <aside className="at-vside" aria-label="Réglages et informations de la photo">
          {photo.error && <p className="error">JSON illisible, à corriger à la main : {photo.error}</p>}
          {error && <p className="error">{error}</p>}
          {done && (
            <div className="at-report" role="status">
              <div className="at-grow">
                <strong>Lot vérifié.</strong>
                <span>{countsLabel.replace(" · 0 à vérifier", "")}.</span>
              </div>
              <a className="btn primary" href={href({ name: "atelier-group" })}>Regrouper</a>
            </div>
          )}

          <div className="at-block">
            <span className="at-label">Image</span>
            <div className="at-row">
              <button className="icon-btn" aria-label="Tourner de 90° vers la gauche" disabled={!editable} onClick={() => edit({ rotate: (photo.rotate + 270) % 360 })}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 102.3-5.6" /><path d="M4 4v4h4" /></svg>
              </button>
              <button className="icon-btn" aria-label="Tourner de 90° vers la droite" disabled={!editable} onClick={() => edit({ rotate: (photo.rotate + 90) % 360 })}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 11-2.3-5.6" /><path d="M20 4v4h-4" /></svg>
              </button>
              <button className={`btn at-bw${photo.bw ? " on" : ""}`} role="switch" aria-checked={photo.bw} disabled={!editable} onClick={() => edit({ bw: !photo.bw })}>
                Noir et blanc
              </button>
            </div>
            <div className="at-row">
              <div className="seg" role="radiogroup" aria-label="Type de support pour la détection">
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
            <span className="at-meta">{photo.corners ? "Coins déplaçables sur l'image (ou au clavier)." : "Image entière : déplacez un coin pour recadrer."}</span>
          </div>

          <TagsBlock photo={photo} prev={prev} known={known} input={tagInput} disabled={!editable} onAdd={addTags} onSet={(tags) => edit({ tags })} onSamePrev={samePrev} />

          <Description key={photo.id} value={photo.description} disabled={!editable} onChange={(description) => edit({ description })} />

          <div className="at-note">
            Groupe, date et lieu : à l'étape <a href={href({ name: "atelier-group" })}>Regrouper</a>. Tout est enregistré au fil de l'eau à côté de la photo.
            {photo.group && <> Groupe : <strong>{photo.group.name}</strong>.</>}
          </div>

          <div className="at-grow" />
          <div className="at-row">
            <button className="btn" disabled={!editable} onClick={() => mark("discarded")}>Écarter</button>
            <button className="btn primary at-next" disabled={!editable} onClick={() => mark("checked")}>Vérifiée, suivante</button>
          </div>
        </aside>
      </div>
    </div>
  );
}

function TagsBlock(p: {
  photo: AtelierPhoto;
  prev?: AtelierPhoto;
  known: { name: string; category: TagCategory; count: number }[];
  input: React.RefObject<HTMLInputElement>;
  disabled: boolean;
  onAdd: (tags: TagRef[]) => void;
  onSet: (tags: TagRef[]) => void;
  onSamePrev: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TagCategory>("theme");
  const have = new Set(p.photo.tags.map((t) => t.name.toLowerCase()));
  const suggestions = p.known.filter((t) => !have.has(t.name.toLowerCase())).slice(0, 5);
  const valid = name.trim().length > 0 && !/[|,]/.test(name);
  const prevTags = p.prev?.tags.filter((t) => !have.has(t.name.toLowerCase())) ?? [];

  return (
    <div className="at-block">
      <span className="at-label">Tags</span>
      <div className="at-tags">
        {p.photo.tags.length ? (
          p.photo.tags.map((t) => (
            <span key={t.name} className="tag" title={CATEGORIES.find((c) => c.value === t.category)?.label}>
              {t.name}
              <button aria-label={`Retirer le tag ${t.name}`} disabled={p.disabled} onClick={() => p.onSet(p.photo.tags.filter((x) => x !== t))}>
                ×
              </button>
            </span>
          ))
        ) : (
          <span className="at-meta">Aucun tag</span>
        )}
      </div>
      <form
        className="at-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          p.onAdd([{ name: name.trim(), category: knownCategory(p.known, name) ?? category }]);
          setName("");
        }}
      >
        <input
          ref={p.input}
          className="at-input at-grow"
          aria-label="Ajouter un tag"
          placeholder="Ajouter un tag…"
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
        <select className="at-input" aria-label="Catégorie du tag" value={category} disabled={p.disabled} onChange={(e) => setCategory(e.target.value as TagCategory)}>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>{c.label}</option>
          ))}
        </select>
        <datalist id="at-known-tags">
          {p.known.map((t) => (
            <option key={t.name} value={t.name} />
          ))}
        </datalist>
      </form>
      {name && !valid && <span className="error">Pas de « | » ni de « , » dans un tag.</span>}
      {suggestions.length > 0 && (
        <div className="at-tags">
          {suggestions.map((t) => (
            <button key={t.name} className="tag add" disabled={p.disabled} onClick={() => p.onAdd([{ name: t.name, category: t.category }])}>
              + {t.name}
            </button>
          ))}
        </div>
      )}
      {prevTags.length > 0 && (
        <button className="btn small at-same" disabled={p.disabled} onClick={p.onSamePrev}>
          Mêmes tags que la précédente ({prevTags.map((t) => t.name).join(", ")})
        </button>
      )}
    </div>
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
