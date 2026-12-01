import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, type TagCategory, type TagRef } from "./api";
import { useKnownTags } from "./tags";

const keyOf = (t: TagRef) => `${t.category}|${t.name.toLowerCase()}`;

/** Fenêtre « Tags » : recherche, tags existants par catégorie (un clic les choisit), création d'un nouveau tag.
 * Les choix s'accumulent, puis « Appliquer » les envoie d'un coup. Avec `current`, les tags déjà posés apparaissent
 * cochés et un clic les retire. */
export function TagPicker(p: {
  target: string;
  busy: boolean;
  note?: string; // sous le titre ; par défaut : écrit dans les fichiers (bibliothèque)
  withAtelier?: boolean; // propose aussi les tags de l'atelier
  current?: TagRef[]; // tags déjà posés sur la cible : décochables (onSubmit reçoit alors les retraits)
  onSubmit: (add: TagRef[], remove: TagRef[]) => void;
  onClose: () => void;
}) {
  const known = useKnownTags(p.withAtelier);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TagCategory | "all">("all");
  const [newCat, setNewCat] = useState<TagCategory>("theme");
  const [add, setAdd] = useState<TagRef[]>([]);
  const [remove, setRemove] = useState<TagRef[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const current = p.current;
  const onIt = useMemo(() => new Set((current ?? []).map(keyOf)), [current]);

  useEffect(() => {
    input.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && p.onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tags posés qui ne sont pas (ou plus) dans la liste des connus : proposés aussi, pour pouvoir les retirer.
  const all = useMemo(() => {
    const seen = new Set(known.map(keyOf));
    const extra = (current ?? []).filter((t) => !seen.has(keyOf(t))).map((t) => ({ ...t, count: 0 }));
    return [...known, ...extra];
  }, [known, current]);

  const q = query.trim().toLowerCase();
  const shown = all.filter((t) => (filter === "all" || t.category === filter) && (!q || t.name.toLowerCase().includes(q)));
  const exact = all.find((t) => t.name.toLowerCase() === q);
  const valid = q.length > 0 && !/[|,]/.test(query);
  const canCreate = valid && !exact && !add.some((t) => t.name.toLowerCase() === q);

  const state = (t: TagRef): "on" | "add" | "remove" | "off" => {
    const k = keyOf(t);
    if (add.some((a) => keyOf(a) === k)) return "add";
    if (remove.some((r) => keyOf(r) === k)) return "remove";
    return onIt.has(k) ? "on" : "off";
  };
  const toggle = (t: TagRef) => {
    const ref = { name: t.name, category: t.category };
    const k = keyOf(ref);
    if (onIt.has(k)) setRemove((r) => (r.some((x) => keyOf(x) === k) ? r.filter((x) => keyOf(x) !== k) : [...r, ref]));
    else setAdd((a) => (a.some((x) => keyOf(x) === k) ? a.filter((x) => keyOf(x) !== k) : [...a, ref]));
  };
  const create = () => {
    if (!canCreate) return;
    setAdd((a) => [...a, { name: query.trim(), category: newCat }]);
    setQuery("");
  };
  const enter = () => {
    if (exact) {
      if (state(exact) === "off" || state(exact) === "remove") toggle(exact);
      setQuery("");
    } else if (canCreate) create();
    else if (shown.length === 1) {
      if (state(shown[0]) === "off") toggle(shown[0]);
      setQuery("");
    }
  };

  const changes = add.length + remove.length;
  const byCat = CATEGORIES.map((c) => ({ ...c, tags: shown.filter((t) => t.category === c.value) })).filter((c) => c.tags.length);
  const staged = add.filter((a) => !all.some((t) => keyOf(t) === keyOf(a))); // créés ici : pas dans la liste

  return (
    <div className="dialog-backdrop" onClick={p.onClose}>
      <form
        className="dialog wide tp"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (changes && !p.busy) p.onSubmit(add, remove);
        }}
      >
        <div className="tp-head">
          <div>
            <h2 id="tag-title">Tags</h2>
            <p className="dialog-sub">{p.target}. {p.note ?? "Les tags sont écrits dans les fichiers (XMP)."}</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Fermer" onClick={p.onClose}>×</button>
        </div>

        <div className="tp-search">
          <input
            ref={input}
            className="tp-input"
            placeholder="Rechercher ou créer un tag…"
            value={query}
            maxLength={100}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                enter();
              }
            }}
          />
          <div className="seg tp-filter" role="radiogroup" aria-label="Catégorie">
            {[{ value: "all" as const, label: "Tous" }, ...CATEGORIES].map((c) => (
              <label key={c.value} className={filter === c.value ? "on" : ""}>
                <input type="radio" name="tp-filter" checked={filter === c.value} onChange={() => setFilter(c.value)} />
                {c.label}
              </label>
            ))}
          </div>
        </div>

        {query && !valid && <p className="error">Pas de « | » ni de « , » dans un tag.</p>}
        {canCreate && (
          <div className="tp-create">
            <span>Créer « <strong>{query.trim()}</strong> » comme</span>
            <div className="seg">
              {CATEGORIES.map((c) => (
                <label key={c.value} className={newCat === c.value ? "on" : ""}>
                  <input type="radio" name="tp-new" checked={newCat === c.value} onChange={() => setNewCat(c.value)} />
                  {c.label}
                </label>
              ))}
            </div>
            <button type="button" className="btn small primary" onClick={create}>Créer ↵</button>
          </div>
        )}

        <div className="tp-list">
          {staged.length > 0 && (
            <section>
              <h3>Nouveaux</h3>
              <div className="tp-chips">
                {staged.map((t) => (
                  <button type="button" key={keyOf(t)} className="tp-chip add" onClick={() => toggle(t)} title="Cliquer pour annuler">
                    ✓ {t.name}
                    <small>{CATEGORIES.find((c) => c.value === t.category)?.label}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
          {byCat.map((c) => (
            <section key={c.value}>
              <h3>{c.label} <span>{c.tags.length}</span></h3>
              <div className="tp-chips">
                {c.tags.map((t) => {
                  const s = state(t);
                  return (
                    <button type="button" key={keyOf(t)} className={`tp-chip ${s}`} aria-pressed={s === "on" || s === "add"} onClick={() => toggle(t)}>
                      {(s === "on" || s === "add") && "✓ "}
                      {t.name}
                      {t.count > 0 && <small>{t.count}</small>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {!byCat.length && !staged.length && <p className="muted">{q ? "Aucun tag ne correspond : saisissez-le pour le créer." : "Aucun tag pour l'instant."}</p>}
        </div>

        <div className="dialog-actions tp-foot">
          <span className="tp-summary">
            {changes === 0 ? "Aucun changement." : [add.length ? `${add.length} à ajouter` : "", remove.length ? `${remove.length} à retirer` : ""].filter(Boolean).join(" · ")}
          </span>
          <button type="button" className="btn" onClick={p.onClose}>Annuler</button>
          <button type="submit" className="btn primary" disabled={!changes || p.busy}>
            {p.busy ? "Écriture…" : "Appliquer"}
          </button>
        </div>
      </form>
    </div>
  );
}
