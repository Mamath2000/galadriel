import { useCallback, useEffect, useState } from "react";
import { api, type Meta, type Mode, type Photo, type Point } from "./api";
import CropEditor from "./CropEditor";
import "./import.css";

const FULL: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

export default function ImportView() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [current, setCurrent] = useState<Photo | null>(null);
  const [corners, setCorners] = useState<Point[]>(FULL);
  const [group, setGroup] = useState("");
  const [meta, setMeta] = useState<Meta>({ keywords: [] });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [autoCrop, setAutoCrop] = useState(true);
  const [rotation, setRotation] = useState(0); // horaire, appliquée à l'aperçu et à l'export
  const [batchRotation, setBatchRotation] = useState(0);
  const [mode, setMode] = useState<Mode>("auto");

  const refresh = useCallback(() => api.photos().then(setPhotos).catch((e) => setMsg(e.message)), []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 15000); // nouveaux scans arrivés via Syncthing
    return () => clearInterval(t);
  }, [refresh]);

  const open = async (p: Photo) => {
    setCurrent(p);
    setRotation(0);
    setCorners(FULL);
    setMsg(null);
    try {
      const { source } = await api.info(p.id);
      if (source === "preview") setMsg("RAW non décodé : l'aperçu JPEG intégré du fichier est utilisé (sans développement RAW).");
      const { corners } = await api.detect(p.id, 0, mode);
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

  // Rotation de 90° horaire : l'aperçu pivote et les coins suivent ((x, y) → (1 − y, x)).
  const rotate = () => {
    setRotation((r) => (r + 90) % 360);
    setCorners((cs) => cs.map(([x, y]) => [1 - y, x] as Point));
  };

  const detectAgain = () =>
    run(async () => {
      const r = await api.detect(current!.id, rotation, mode);
      setCorners(r.corners ?? FULL);
      if (!r.corners) setMsg("Aucun bord détecté : ajustez les poignées à la main.");
    });

  const exportPhoto = () =>
    run(async () => {
      const { path } = await api.export(current!.id, corners, group, meta, rotation);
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
      const r = await api.batchExport([...selected], group, meta, autoCrop, batchRotation, mode);
      const errors = r.results.filter((x) => x.error).map((x) => x.error);
      setMsg(`${r.ok} exportée(s), ${r.failed} en échec${errors.length ? ` : ${errors.join(" ; ")}` : ""}`);
      setSelected(new Set(r.results.filter((x) => x.error).map((x) => x.id)));
      await refresh();
    });

  const set = (k: keyof Meta, v: unknown) => setMeta((m) => ({ ...m, [k]: v === "" ? undefined : v }));

  return (
    <div className="poc"><div className="app">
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
          <CropEditor key={`${current.id}-${rotation}`} src={api.previewUrl(current.id, rotation)} corners={corners} onChange={setCorners} />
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
        <label>Type de support
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="auto">Automatique</option>
            <option value="slide">Diapositive (cadre noir)</option>
            <option value="paper">Tirage papier</option>
          </select>
        </label>
        <div className="row">
          <button disabled={!current || busy} onClick={rotate} title="Pivoter de 90° dans le sens horaire">↻ Pivoter</button>
          <button disabled={!current || busy} onClick={detectAgain}>Détecter les bords</button>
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
            <label>Rotation du lot
              <select value={batchRotation} onChange={(e) => setBatchRotation(Number(e.target.value))}>
                <option value={0}>Aucune</option>
                <option value={90}>90° horaire</option>
                <option value={180}>180°</option>
                <option value={270}>90° anti-horaire</option>
              </select>
            </label>
            <button className="primary" disabled={!group.trim() || busy} onClick={exportBatch}>
              {busy ? "…" : `Exporter le lot (${selected.size})`}
            </button>
            <p className="hint">Le groupe et les métadonnées ci-dessus sont appliqués à toutes les photos cochées.</p>
          </div>
        )}
        {msg && <p className="msg">{msg}</p>}
      </section>
    </div></div>
  );
}
