import { useEffect, useRef, useState } from "react";
import { CATEGORIES, type TagCategory, type TagRef } from "./api";
import { knownCategory, useKnownTags } from "./tags";

/** Fenêtre « Ajouter un tag » : nom (avec les tags existants en suggestion) et catégorie. */
export function TagPicker(p: {
  target: string;
  busy: boolean;
  note?: string; // sous le titre ; par défaut : écrit dans les fichiers (bibliothèque)
  withAtelier?: boolean; // propose aussi les tags de l'atelier
  onSubmit: (t: TagRef) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<TagCategory>("theme");
  const known = useKnownTags(p.withAtelier);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && p.onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Un tag existant choisi dans la liste reprend sa catégorie.
  const pick = (value: string) => {
    setName(value);
    const cat = knownCategory(known, value);
    if (cat) setCategory(cat);
  };
  const valid = name.trim().length > 0 && !/[|,]/.test(name);

  return (
    <div className="dialog-backdrop" onClick={p.onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !p.busy) p.onSubmit({ name: name.trim(), category });
        }}
      >
        <h2 id="tag-title">Ajouter un tag</h2>
        <p className="dialog-sub">{p.target}. {p.note ?? "Le tag est écrit dans les fichiers (XMP)."}</p>
        <label className="field">
          Tag
          <input ref={input} list="known-tags" value={name} onChange={(e) => pick(e.target.value)} maxLength={100} autoComplete="off" />
          <datalist id="known-tags">
            {known.map((t) => (
              <option key={t.name} value={t.name} />
            ))}
          </datalist>
        </label>
        <fieldset className="field">
          <legend>Catégorie</legend>
          <div className="seg">
            {CATEGORIES.map((c) => (
              <label key={c.value} className={category === c.value ? "on" : ""}>
                <input type="radio" name="category" value={c.value} checked={category === c.value} onChange={() => setCategory(c.value)} />
                {c.label}
              </label>
            ))}
          </div>
        </fieldset>
        {name && !valid && <p className="error">Pas de « | » ni de « , » dans un tag.</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={p.onClose}>
            Annuler
          </button>
          <button type="submit" className="btn primary" disabled={!valid || p.busy}>
            {p.busy ? "Écriture…" : "Ajouter"}
          </button>
        </div>
      </form>
    </div>
  );
}
