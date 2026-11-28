import { useCallback, useEffect, useState } from "react";
import { api, type Meta, type Photo, type Point } from "./api";
import CropEditor from "./CropEditor";

const FULL: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

export default function App() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [current, setCurrent] = useState<Photo | null>(null);
  const [corners, setCorners] = useState<Point[]>(FULL);
  const [group, setGroup] = useState("");
  const [meta, setMeta] = useState<Meta>({ keywords: [] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [autoCrop, setAutoCrop] = useState(true);

  const refresh = useCallback(() => api.photos().then(setPhotos).catch((e) => setMsg(e.message)), []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000); // nouveaux scans arrivés via Syncthing
    return () => clearInterval(t);
  }, [refresh]);

  const open = async (p: Photo) => {
    setCurrent(p);
    setCorners(FULL);
    setMsg(null);
    try {
      const { source } = await api.info(p.id);
      if (source === "preview") setMsg("RAW non décodé : l'aperçu JPEG intégré du fichier est utilisé (sans développement RAW).");
      const { corners } = await api.detect(p.id);
      if (corners) setCorners(corners);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportPhoto = () =>
    run(async () => {
      const { path } = await api.export(current!.id, corners, group, meta);
      setMsg(`Exporté : ${path}`);
      await refresh();
      const next = photos.find((p) => !p.exported && p.id !== current!.id);
      if (next) await open(next);
    });

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const pending = photos.filter((p) => !p.exported);
  const selectAll = () => setSelected(new Set(pending.map((p) => p.id)));

  const exportBatch = () =>
    run(async () => {
      const r = await api.batchExport([...selected], group, meta, autoCrop);
      const errors = r.results.filter((x) => x.error).map((x) => x.error);
      setMsg(`${r.ok} exportée(s), ${r.failed} en échec${errors.length ? ` : ${errors.join(" ; ")}` : ""}`);
      setSelected(new Set(r.results.filter((x) => x.error).map((x) => x.id)));
      await refresh();
    });

  const set = (k: keyof Meta, v: unknown) => setMeta((m) => ({ ...m, [k]: v === "" ? undefined : v }));

  return (
    <div className="app">
      <aside>
        <h1>Galadriel</h1>
        <div className="row">
          <button onClick={selectAll} disabled={pending.length === 0}>Tout sélectionner</button>
          <button onClick={() => setSelected(new Set())} disabled={selected.size === 0}>Aucune</button>
        </div>
        <ul>
          {photos.map((p) => (
            <li key={p.id} className={`${p.id === current?.id ? "sel" : ""} ${p.exported ? "done" : ""}`} onClick={() => open(p)}>
              <input
                type="checkbox"
                checked={selected.has(p.id)}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggle(p.id)}
              />
              {p.name}
            </li>
          ))}
          {photos.length === 0 && <li className="empty">Aucun scan dans la boîte d'arrivée.</li>}
        </ul>
      </aside>
      <main>
        {current ? (
          <CropEditor src={api.previewUrl(current.id)} corners={corners} onChange={setCorners} />
        ) : (
          <p className="empty">Choisissez une photo.</p>
        )}
      </main>
      <section>
        <label>Groupe (dossier)
          <input value={group} onChange={(e) => setGroup(e.target.value)} placeholder="1985/Vacances" />
        </label>
        <label>Date de la prise de vue
          <input value={meta.date_taken ?? ""} onChange={(e) => set("date_taken", e.target.value)} placeholder="1985-07-14" />
        </label>
        <label>Description
          <textarea value={meta.description ?? ""} onChange={(e) => set("description", e.target.value)} />
        </label>
        <label>Mots-clés / personnes (séparés par des virgules)
          <input
            value={meta.keywords.join(", ")}
            onChange={(e) => setMeta((m) => ({ ...m, keywords: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) }))}
          />
        </label>
        <div className="row">
          <label>Latitude<input type="number" step="any" value={meta.latitude ?? ""} onChange={(e) => set("latitude", e.target.value === "" ? "" : Number(e.target.value))} /></label>
          <label>Longitude<input type="number" step="any" value={meta.longitude ?? ""} onChange={(e) => set("longitude", e.target.value === "" ? "" : Number(e.target.value))} /></label>
        </div>
        <div className="row">
          <button disabled={!current || busy} onClick={() => run(async () => { const r = await api.detect(current!.id); setCorners(r.corners ?? FULL); })}>
            Détecter les bords
          </button>
          <button className="primary" disabled={!current || !group.trim() || busy} onClick={exportPhoto}>
            {busy ? "…" : "Exporter"}
          </button>
        </div>
        {selected.size > 0 && (
          <div className="batch">
            <label className="check">
              <input type="checkbox" checked={autoCrop} onChange={(e) => setAutoCrop(e.target.checked)} />
              Recadrer automatiquement (détection des bords)
            </label>
            <button className="primary" disabled={!group.trim() || busy} onClick={exportBatch}>
              {busy ? "…" : `Exporter le lot (${selected.size})`}
            </button>
            <p className="hint">Le groupe et les métadonnées ci-dessus sont appliqués à toutes les photos cochées.</p>
          </div>
        )}
        {msg && <p className="msg">{msg}</p>}
      </section>
    </div>
  );
}
