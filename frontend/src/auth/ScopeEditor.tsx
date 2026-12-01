import { useEffect, useMemo, useState } from "react";
import { fmt, library, photos, type FolderInfo, type TagInfo } from "../library/api";
import { auth, authMessage, type Me, type ScopeInfo } from "./api";

/**
 * Périmètre de visibilité d'un compte viewer (homelab#417) : les dossiers (sous-dossiers compris) et les tags qu'il
 * voit, partout dans l'application. Sans rien, il ne voit rien. Enregistré tout de suite, côté serveur.
 */
export function ScopeEditor({ user, onClose, onSaved }: { user: Me; onClose: () => void; onSaved: () => void }) {
  const [info, setInfo] = useState<ScopeInfo | null>(null);
  const [folders, setFolders] = useState<FolderInfo[]>([]);
  const [tags, setTags] = useState<TagInfo[]>([]);
  const [pickedFolders, setPickedFolders] = useState<number[]>([]);
  const [pickedTags, setPickedTags] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    Promise.all([auth.scope.get(user.id), library.folders(), library.tags()])
      .then(([i, f, t]) => {
        setInfo(i);
        setFolders(f);
        setTags(t);
        setPickedFolders(i.folders.map((x) => x.id));
        setPickedTags(i.tags.map((x) => x.id));
      })
      .catch((e) => setError(authMessage(e)));
  }, [user.id]);

  const folderById = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);
  const tagById = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const dirty =
    !!info && (JSON.stringify([...pickedFolders].sort()) !== JSON.stringify(info.folders.map((f) => f.id).sort()) ||
      JSON.stringify([...pickedTags].sort()) !== JSON.stringify(info.tags.map((t) => t.id).sort()));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setInfo(await auth.scope.put(user.id, pickedFolders, pickedTags));
      setSaved(true);
      onSaved();
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const label = (f: FolderInfo) => f.rel_path || "Archives (toute la bibliothèque)";
  return (
    <section className="scope-editor" aria-label={`Périmètre de ${user.username}`}>
      <div className="scope-head">
        <h3>Ce que voit {user.name || user.username}</h3>
        <button className="btn small" onClick={onClose}>Fermer</button>
      </div>
      <p className="hint">
        Les photos de ces dossiers (sous-dossiers compris) <strong>et</strong> celles qui portent ces tags, partout dans
        l'application. Le reste n'existe pas pour ce compte : ni listé, ni compté, ni atteignable.
      </p>
      {error && <p className="error" role="alert">{error}</p>}

      <div className="scope-group">
        <span className="scope-label">Dossiers</span>
        <div className="scope-chips">
          {pickedFolders.map((id) => (
            <span key={id} className="scope-chip">
              {folderById.get(id) ? label(folderById.get(id)!) : `dossier ${id}`}
              <button aria-label={`Retirer ${folderById.get(id)?.rel_path ?? id}`} onClick={() => { setPickedFolders(pickedFolders.filter((x) => x !== id)); setSaved(false); }}>×</button>
            </span>
          ))}
          {pickedFolders.length === 0 && <span className="hint">Aucun dossier</span>}
        </div>
        <select aria-label="Ajouter un dossier" value="" onChange={(e) => { if (e.target.value) { setPickedFolders([...pickedFolders, Number(e.target.value)]); setSaved(false); } }}>
          <option value="">+ ajouter un dossier…</option>
          {folders.filter((f) => !pickedFolders.includes(f.id)).sort((a, b) => a.rel_path.localeCompare(b.rel_path, "fr")).map((f) => (
            <option key={f.id} value={f.id}>{label(f)} ({fmt(f.total)})</option>
          ))}
        </select>
      </div>

      <div className="scope-group">
        <span className="scope-label">Tags</span>
        <div className="scope-chips">
          {pickedTags.map((id) => (
            <span key={id} className="scope-chip">
              {tagById.get(id)?.name ?? `tag ${id}`}
              <button aria-label={`Retirer ${tagById.get(id)?.name ?? id}`} onClick={() => { setPickedTags(pickedTags.filter((x) => x !== id)); setSaved(false); }}>×</button>
            </span>
          ))}
          {pickedTags.length === 0 && <span className="hint">Aucun tag</span>}
        </div>
        <select aria-label="Ajouter un tag" value="" onChange={(e) => { if (e.target.value) { setPickedTags([...pickedTags, Number(e.target.value)]); setSaved(false); } }}>
          <option value="">+ ajouter un tag…</option>
          {tags.filter((t) => !pickedTags.includes(t.id)).map((t) => (
            <option key={t.id} value={t.id}>{t.name} ({fmt(t.count)})</option>
          ))}
        </select>
      </div>

      <div className="scope-foot">
        <span className="scope-visible" role="status">
          {info ? (saved && !dirty ? `Enregistré : ce compte voit ${photos(info.visible).toLowerCase()}.` : `Actuellement : ${photos(info.visible).toLowerCase()}.`) : ""}
        </span>
        <button className="btn primary" disabled={busy || !dirty} onClick={save}>Enregistrer le périmètre</button>
      </div>
    </section>
  );
}
