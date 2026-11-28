import { useCallback, useEffect, useState } from "react";
import { fmt, photos } from "../library/api";
import { href } from "../router";
import { atelier, type ExportGroup, type ExportPreview, type Group, type RunStatus } from "./api";
import "./atelier.css";
import { Steps } from "./Steps";

export function Export({ group, onDone }: { group?: string; onDone: () => void }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [selection, setSelection] = useState(group ?? "all");
  const [preview, setPreview] = useState<ExportPreview | null>(null);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [run, setRun] = useState<RunStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshGroups = useCallback(async () => {
    const result = await atelier.plan();
    setGroups(result.groups);
    if (selection !== "all" && !result.groups.some((g) => g.id === selection)) setSelection("all");
  }, [selection]);

  useEffect(() => {
    let live = true;
    Promise.all([atelier.plan(), atelier.runStatus()])
      .then(([plan, status]) => {
        if (!live) return;
        setGroups(plan.groups);
        setRun(status);
        if (group && !plan.groups.some((g) => g.id === group)) setSelection("all");
      })
      .catch((e) => {
        if (live) setError((e as Error).message);
      });
    return () => {
      live = false;
    };
  }, [group]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setPreview(null);
    setError(null);
    atelier
      .exportPreview(selection === "all" ? undefined : [selection])
      .then((result) => {
        if (live) setPreview(result);
      })
      .catch((e) => {
        if (live) setError((e as Error).message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [selection, previewVersion]);

  useEffect(() => {
    if (!run?.running) return;
    let live = true;
    const poll = async () => {
      try {
        const status = await atelier.runStatus();
        if (!live) return;
        setRun(status);
        if (!status.running) {
          onDone();
          await refreshGroups();
          if (live) setPreviewVersion((v) => v + 1);
        }
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    };
    const timer = window.setInterval(poll, 1000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [run?.running, onDone, refreshGroups]);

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

  const status = run?.status;
  const canExecute = !!preview && !preview.running && !run?.running && preview.exiftool &&
    (preview.total > 0 || preview.discarded.length > 0);

  return (
    <>
      <Steps current="export" version={previewVersion} />
      <main className="page at-page at-export">
        <div className="page-head">
          <div>
            <div className="crumb">Atelier</div>
            <h1>Exécuter le plan</h1>
            <div className="sub">Vérifiez les fichiers et métadonnées avant leur écriture dans la bibliothèque.</div>
          </div>
        </div>

        {error && <p className="error">{error}</p>}

        <section className="at-section" aria-labelledby="export-choice">
          <label className="at-field at-export-choice" id="export-choice">
            <span>À exécuter</span>
            <select
              className="at-input"
              value={selection}
              disabled={starting || !!run?.running}
              onChange={(e) => setSelection(e.target.value)}
            >
              <option value="all">Tous les groupes prêts</option>
              {groups?.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>

          {loading && <div className="at-empty">Préparation du récapitulatif…</div>}
          {preview && (
            <>
              {!preview.exiftool && <p className="error">exiftool est absent : l’exécution est indisponible.</p>}
              {preview.running && <p className="at-warn">Une exécution est déjà en cours.</p>}
              <div className="at-export-summary" aria-live="polite">
                <span><strong>{photos(preview.total)}</strong> à exporter</span>
                <span><strong>{fmt(preview.groups.length)}</strong> groupe(s)</span>
                {preview.discarded.length > 0 && (
                  <span><strong>{fmt(preview.discarded.reduce((n, d) => n + d.count, 0))}</strong> écartée(s) à archiver</span>
                )}
              </div>

              {preview.groups.length === 0 && preview.discarded.length === 0 ? (
                <div className="at-empty">
                  {selection === "all"
                    ? "Aucun groupe prêt à exporter."
                    : "Ce groupe ne contient aucune photo vérifiée à exporter."}
                  {" "}<a href={href({ name: "atelier-group" })}>Revoir les groupes</a>
                </div>
              ) : (
                <div className="at-export-groups">
                  {preview.groups.map((g) => (
                    <ExportGroupCard key={g.id} group={g} ready={preview.ready.includes(g.id)} />
                  ))}
                </div>
              )}

              {preview.discarded.length > 0 && (
                <section className="at-export-archive" aria-labelledby="export-discarded">
                  <h2 id="export-discarded">Photos écartées à archiver</h2>
                  <p>Les photos écartées des lots sans photo à vérifier seront déplacées avec leurs JSON vers l’archive.</p>
                  <ul>
                    {preview.discarded.map((d) => <li key={d.lot}>{d.lot} — {photos(d.count)}</li>)}
                  </ul>
                </section>
              )}

              <div className="at-row">
                <button className="btn primary" disabled={!canExecute || starting} onClick={execute}>
                  {starting ? "Démarrage…" : selection === "all" ? "Exécuter les groupes prêts" : "Exécuter ce groupe"}
                </button>
                <a className="btn" href={href({ name: "atelier-group" })}>Retour aux groupes</a>
              </div>
            </>
          )}
        </section>

        {run?.running && status && (
          <section className="at-section at-export-progress" aria-live="polite">
            <h2>Exécution en cours</h2>
            <p>{status.current ?? "Préparation…"} · {fmt(status.done)} / {fmt(status.total)}</p>
            <progress value={status.done} max={Math.max(status.total, 1)} />
          </section>
        )}

        {status && !run?.running && (
          <RunReport status={status} />
        )}
      </main>
    </>
  );
}

function ExportGroupCard({ group, ready }: { group: ExportGroup; ready: boolean }) {
  return (
    <section className="at-export-group" aria-labelledby={`export-${group.id}`}>
      <div className="at-export-group-head">
        <div>
          <h2 id={`export-${group.id}`}>{group.name}</h2>
          <div className="at-meta">
            <code>{group.path}/</code> · {photos(group.files.length)}
            {group.exists && ` · numérotation à partir de ${group.first}`}
          </div>
        </div>
        <span className={`at-export-badge${ready ? " ready" : ""}`}>{ready ? "Prêt" : "Partiel"}</span>
      </div>

      {group.files.length > 0 && (
        <div className="at-export-files">
          {group.files.map((file) => (
            <article className="at-export-file" key={file.id}>
              <div className="at-export-filename"><strong>{file.file}</strong><span className="at-meta">{file.lot_name} · {file.name}</span></div>
              <dl>
                <div><dt>Date</dt><dd>{file.date}</dd></div>
                <div><dt>Lieu</dt><dd>{file.place ?? "—"}</dd></div>
                <div><dt>Description</dt><dd>{file.description ?? "—"}</dd></div>
                <div><dt>Tags</dt><dd>{file.tags.length ? file.tags.map((t) => t.name).join(", ") : "—"}</dd></div>
                <div><dt>Rendu</dt><dd>{file.source === "raw" ? "RAW développé" : "JPEG"}{file.cropped ? " · recadré" : ""}{file.rotate ? ` · rotation ${file.rotate}°` : ""}{file.bw ? " · noir et blanc" : ""}</dd></div>
              </dl>
            </article>
          ))}
        </div>
      )}

      {group.skipped.length > 0 && (
        <div className="at-export-skipped">
          <strong>{fmt(group.skipped.length)} photo(s) laissée(s) dans l’atelier</strong>
          <ul>{group.skipped.map((item, i) => <li key={item.id ?? `${item.name}-${i}`}>{item.name} — {item.reason}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

function RunReport({ status }: { status: NonNullable<RunStatus["status"]> }) {
  const exported = status.groups.reduce((n, g) => n + g.exported.length, 0);
  const failed = status.groups.reduce((n, g) => n + g.failed.length, 0);
  return (
    <section className="at-section at-export-report" aria-labelledby="export-report">
      <h2 id="export-report">{status.error ? "Exécution interrompue" : "Dernière exécution"}</h2>
      {status.error && <p className="error">{status.error}</p>}
      {!status.error && <p>{photos(exported)} exportée(s) · {fmt(failed)} en échec · {fmt(status.discarded)} écartée(s) archivée(s)</p>}
      {status.groups.map((g) => (
        <div className="at-export-result" key={g.id}>
          <strong>{g.name}</strong>
          {g.exported.map((item) => <span key={item.id}>✓ {item.file}</span>)}
          {g.failed.map((item) => <span className="error" key={item.id}>Échec · {item.name} : {item.error}</span>)}
        </div>
      ))}
      {status.lots_removed.length > 0 && <p className="at-meta">Lots retirés de l’atelier : {status.lots_removed.join(", ")}</p>}
      {status.warnings.map((warning, i) => <p className="at-warn" key={`${warning}-${i}`}>{warning}</p>)}
    </section>
  );
}
