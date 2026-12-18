import { useCallback, useEffect, useState } from "react";
import { fmt, photos } from "../library/api";
import { href } from "../router";
import { atelier, formatGroupDate, photoTransform, type ExportFile, type ExportGroup, type ExportPreview, type Group, type RunStatus } from "./api";
import "./atelier.css";
import { Steps } from "./Steps";

/** Atelier, étape 5 : exécuter le plan — un groupe, ou tous les groupes prêts. Récapitulatif (dossier, noms des
 * fichiers, métadonnées), puis suivi et compte rendu. */
export function Export({ group, onDone }: { group?: string; onDone: () => void }) {
  const [groups, setGroups] = useState<Group[]>([]);
  const [selection, setSelection] = useState(group ?? "all");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [run, setRun] = useState<RunStatus | null>(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [pl, st] = await Promise.all([atelier.plan(), atelier.runStatus()]);
      setGroups(pl.groups);
      setRun(st);
      setPreview(await atelier.exportPreview(selection === "all" ? undefined : [selection]));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
      if (selection !== "all") setSelection("all"); // groupe disparu (exporté)
    }
  }, [selection]);
  useEffect(() => {
    load();
  }, [load, version]);

  // Suivi de l'exécution.
  const running = !!run?.running;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(async () => {
      const st = await atelier.runStatus().catch(() => null);
      if (!st) return;
      setRun(st);
      if (!st.running) {
        onDone();
        setVersion((v) => v + 1);
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [running, onDone]);

  const execute = async () => {
    setStarting(true);
    setError(null);
    try {
      setRun(await atelier.execute(selection === "all" ? null : [selection]));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  const archived = preview?.discarded.reduce((n, d) => n + d.count, 0) ?? 0;
  const blocked = !!preview?.groups.some((g) => g.blocked.length > 0); // groupe choisi sans nom ou sans date
  const can = !!preview && !blocked && preview.exiftool && !running && !preview.running && (preview.total > 0 || archived > 0);
  const st = run?.status;

  return (
    <>
      <Steps current="export" version={version} />
      <main className="page at-page">
        <div className="page-head">
          <div>
            <div className="crumb">Atelier</div>
            <h1>Exporter</h1>
            <div className="sub">Chaque groupe devient un dossier de la bibliothèque ; originaux et JSON partent à l'archive.</div>
          </div>
        </div>
        {error && <p className="error">{error}</p>}

        {running && st && (
          <section className="at-report" aria-live="polite">
            <div className="at-grow">
              <strong>Exportation en cours : {fmt(st.done)} sur {fmt(st.total)}</strong>
              <span>{st.current ?? "Préparation…"}</span>
              <div className="at-bar"><div style={{ width: `${(st.done / Math.max(1, st.total)) * 100}%` }} /></div>
            </div>
          </section>
        )}
        {!running && st && <Report status={st} />}

        <div className="at-row">
          <select className="at-input" aria-label="Groupes à exporter" value={selection} disabled={running} onChange={(e) => setSelection(e.target.value)}>
            <option value="all">Tous les groupes prêts{preview && selection === "all" ? ` (${preview.groups.length})` : ""}</option>
            {groups.filter((g) => !g.start || g.id === selection).map((g) => (
              <option key={g.id} value={g.id}>{g.name}{g.blocked.length ? " — incomplet" : g.unchecked ? " — partiel" : ""}</option>
            ))}
          </select>
          <div className="at-grow" />
          {preview && (
            <span className="at-meta">
              {photos(preview.total)} dans {fmt(preview.groups.length)} groupe(s){archived ? ` · ${fmt(archived)} mise(s) de côté à archiver` : ""}
            </span>
          )}
          <button className="btn primary" disabled={!can || starting} onClick={execute}>
            {starting ? "Démarrage…" : preview?.total ? `Exporter ${photos(preview.total).toLowerCase()}` : blocked ? "Exporter" : "Archiver les mises de côté"}
          </button>
        </div>
        {preview && !preview.exiftool && <p className="error">exiftool est absent : l'exportation est impossible.</p>}
        {preview?.running && !running && <p className="at-warn">Une exportation est déjà en cours.</p>}

        {preview && preview.groups.length === 0 && (
          <div className="at-empty">
            {selection === "all" ? "Aucun groupe prêt (un nom, une date, toutes ses photos validées)." : "Ce groupe n'a aucune photo validée."}{" "}
            <a href={href({ name: "atelier-group" })}>Regrouper</a>
          </div>
        )}
        {preview?.groups.map((g) => <GroupCard key={g.id} group={g} ready={preview.ready.includes(g.id)} />)}

        {preview && preview.discarded.length > 0 && (
          <div className="at-foot">
            <strong>Mises de côté archivées</strong> (lots dont toutes les photos sont traitées) :{" "}
            {preview.discarded.map((d) => `${d.lot} (${d.count})`).join(", ")}.
          </div>
        )}
      </main>
    </>
  );
}

function GroupCard({ group: g, ready }: { group: ExportGroup; ready: boolean }) {
  const tags = common(g.files.map((f) => f.tags.map((t) => t.name)));
  const last = g.files.length ? g.files[g.files.length - 1].file : null;
  return (
    <section className="at-xgroup" aria-label={g.name}>
      <div className="at-row">
        <div className="at-grow">
          <span className="at-name">{g.name}</span>
          <span className="at-meta">
            {g.path ? <code>{g.path}/</code> : "Pas encore de dossier"}
            {g.files.length > 0 && <> · <code>{g.files[0].file}</code>{last && last !== g.files[0].file && <> à <code>{last.split(" - ").pop()}</code></>}</>}
          </span>
          <span className="at-meta">
            {g.date ? formatGroupDate(g.date) : "sans date"}
            {g.place && ` · ${g.place}`}
            {g.geo && " (GPS)"}
            {tags.length > 0 && ` · tags : ${tags.join(", ")}`}
          </span>
        </div>
        {g.exists && <span className="at-chip">Dossier existant, suite à partir de {g.first}</span>}
        <span className={`at-chip${ready ? " ok" : ""}`}>{ready ? "Prêt" : g.blocked.length ? "Incomplet" : "Partiel"}</span>
      </div>
      {g.blocked.length > 0 && (
        <p className="error">
          Ne peut pas être exporté : {g.blocked.join(" ; ")}. <a href={href({ name: "atelier-review", id: g.id })}>Compléter le groupe</a>
        </p>
      )}
      <div className="at-xfiles">
        {g.files.map((f) => (
          <figure key={f.id} className="at-xfile" title={details(f, tags)}>
            <div className="at-xthumb">
              <img
                src={atelier.thumb(f.id, f.v)}
                alt=""
                loading="lazy"
                style={{ transform: photoTransform(f), filter: f.bw ? "grayscale(1)" : undefined }}
              />
              <span className="at-num">{f.file.split(" - ").pop()?.replace(/\.jpg$/, "")}</span>
              {(f.own_date || f.own_place) && <span className="at-own">{f.own_date ? f.date : f.place}</span>}
            </div>
            <figcaption className="at-meta">{f.name}</figcaption>
          </figure>
        ))}
      </div>
      {g.skipped.length > 0 && (
        <p className="at-warn">
          Restent dans l'atelier : {g.skipped.map((s) => `${s.name} (${s.reason})`).join(", ")}.
        </p>
      )}
    </section>
  );
}

/** Tags communs à toutes les photos. */
function common(lists: string[][]): string[] {
  if (!lists.length) return [];
  return lists[0].filter((t) => lists.every((l) => l.includes(t)));
}

function details(f: ExportFile, groupTags: string[]): string {
  const own = f.tags.map((t) => t.name).filter((t) => !groupTags.includes(t));
  return [
    f.file,
    `Date : ${f.date}${f.own_date ? " (propre à la photo)" : ""}`,
    `Lieu : ${f.place ?? "—"}${f.own_place ? " (propre à la photo)" : ""}${f.geo ? ` · GPS ${f.geo.lat.toFixed(4)}, ${f.geo.lon.toFixed(4)}` : ""}`,
    own.length ? `Autres tags : ${own.join(", ")}` : null,
    f.description ? `Description : ${f.description}` : null,
    [f.source === "raw" ? "RAW développé" : "JPEG", f.cropped && "recadrée", f.rotate && `tournée de ${f.rotate}°`, f.bw && "noir et blanc"].filter(Boolean).join(", "),
    f.phone ? (f.copied ? "EXIF d'origine gardé, fichier copié sans ré-encodage" : "EXIF d'origine gardé, image ré-encodée") : null,
  ]
    .filter(Boolean)
    .join("\n");
}

function Report({ status: s }: { status: NonNullable<RunStatus["status"]> }) {
  const exported = s.groups.reduce((n, g) => n + g.exported.length, 0);
  const failed = s.groups.flatMap((g) => g.failed.map((f) => ({ ...f, group: g.name })));
  return (
    <section className={`at-report${s.error || failed.length ? " bad" : ""}`} role="status">
      <div className="at-grow">
        <strong>
          {s.error ? "Exportation interrompue" : "Dernière exportation"} : {photos(exported).toLowerCase()} exportée(s)
          {failed.length > 0 && `, ${fmt(failed.length)} en échec`}
          {s.discarded > 0 && `, ${fmt(s.discarded)} mise(s) de côté archivée(s)`}
        </strong>
        {s.error && <span className="error">{s.error}</span>}
        {s.groups.filter((g) => g.exported.length).map((g) => (
          <span key={g.id}>{g.path}/ : {photos(g.exported.length).toLowerCase()}</span>
        ))}
        {failed.map((f) => (
          <span key={f.id} className="error">{f.group} · {f.name} : {f.error} (restée dans l'atelier)</span>
        ))}
        {s.lots_removed.length > 0 && <span>Lots terminés, retirés de l'atelier : {s.lots_removed.join(", ")}.</span>}
        {s.warnings.map((w, i) => <span key={i} className="at-warn">{w}</span>)}
      </div>
      <a className="btn" href={href({ name: "years" })}>Bibliothèque</a>
    </section>
  );
}
