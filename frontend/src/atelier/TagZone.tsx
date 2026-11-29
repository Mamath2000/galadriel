import { useState } from "react";
import { CATEGORIES, type TagCategory, type TagRef } from "../library/api";
import { knownCategory, type KnownTag } from "../library/tags";

const FOLD_KEY = "galadriel.atelier.tag-folds";

function readFolds(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(FOLD_KEY) ?? "{}");
  } catch {
    return {};
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Tags dans une seule zone : saisie d'un nouveau tag, puis tous les tags connus rangés par catégorie (Thème,
 * Personne, Lieu), chaque catégorie repliable (repliée, elle ne montre que les tags appliqués). Un clic ajoute ou
 * retire un tag. `inherited` : tags déjà apportés par le groupe, affichés sans pouvoir être retirés ici. */
export function TagZone(p: {
  value: TagRef[];
  onChange: (tags: TagRef[]) => void;
  known: KnownTag[];
  inherited?: TagRef[];
  disabled?: boolean;
  input?: React.RefObject<HTMLInputElement>;
  id: string; // distingue les listes de suggestions quand plusieurs zones sont affichées
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TagCategory>("theme");
  const [folds, setFolds] = useState(readFolds);
  const inherited = p.inherited ?? [];
  const valid = name.trim().length > 0 && !/[|,]/.test(name);
  const has = (n: string) => p.value.some((t) => same(t.name, n));
  const fromGroup = (n: string) => inherited.some((t) => same(t.name, n));

  const fold = (c: TagCategory) => {
    const next = { ...folds, [c]: !folds[c] };
    setFolds(next);
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(next));
    } catch {
      /* stockage indisponible : l'état n'est pas gardé */
    }
  };
  const toggle = (t: TagRef) => {
    if (p.disabled || fromGroup(t.name)) return;
    // Nom et catégorie seulement : un tag connu porte aussi son nombre de photos, que le serveur refuse.
    p.onChange(has(t.name) ? p.value.filter((x) => !same(x.name, t.name)) : [...p.value, { name: t.name, category: t.category }]);
  };
  const add = () => {
    if (!valid || p.disabled) return;
    const n = name.trim().replace(/\s+/g, " ");
    if (!has(n) && !fromGroup(n)) p.onChange([...p.value, { name: n, category: knownCategory(p.known, n) ?? category }]);
    setName("");
  };

  return (
    <div className="at-tagzone">
      <div className="at-row">
        <input
          ref={p.input}
          className="at-input at-grow"
          aria-label="Nouveau tag"
          placeholder="Ajouter un tag…"
          list={`at-known-${p.id}`}
          value={name}
          maxLength={100}
          autoComplete="off"
          disabled={p.disabled}
          onChange={(e) => {
            setName(e.target.value);
            const c = knownCategory(p.known, e.target.value);
            if (c) setCategory(c);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            } else if (e.key === "Escape") e.currentTarget.blur();
          }}
        />
        <select className="at-input" aria-label="Catégorie du nouveau tag" value={category} disabled={p.disabled} onChange={(e) => setCategory(e.target.value as TagCategory)}>
          {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <datalist id={`at-known-${p.id}`}>
          {p.known.map((t) => <option key={t.name} value={t.name} />)}
        </datalist>
      </div>
      {name && !valid && <span className="error">Pas de « | » ni de « , » dans un tag.</span>}

      <div className="at-tagcats">
        {CATEGORIES.map((c) => {
          // Tags de la catégorie : appliqués (ceux du groupe d'abord), puis connus, sans doublon.
          const mine = [...inherited, ...p.value].filter((t) => t.category === c.value);
          const others = p.known.filter((t) => t.category === c.value && !mine.some((m) => same(m.name, t.name)));
          const shown = folds[c.value] ? mine : [...mine, ...others];
          const applied = mine.length;
          return (
            <section key={c.value} className="at-tagcat">
              <button type="button" className="at-tagcat-head" aria-expanded={!folds[c.value]} onClick={() => fold(c.value)}>
                <span aria-hidden="true">{folds[c.value] ? "▸" : "▾"}</span>
                {c.label}
                <span className="at-meta">{applied ? `${applied} sur ${applied + others.length}` : others.length}</span>
              </button>
              {shown.length > 0 && (
                <div className="at-tags">
                  {shown.map((t) => {
                    const group = fromGroup(t.name);
                    const on = group || has(t.name);
                    return (
                      <button
                        key={t.name}
                        type="button"
                        className={`tag pick${on ? " on" : ""}${group ? " inherited" : ""}`}
                        aria-pressed={on}
                        title={group ? "Tag du groupe" : on ? "Retirer" : "Ajouter"}
                        disabled={p.disabled || group}
                        onClick={() => toggle(t)}
                      >
                        {t.name}
                        {on && !group && <span aria-hidden="true">×</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
