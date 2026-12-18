import { useCallback, useEffect, useState } from "react";
import { fmt, photos } from "../library/api";
import { Tile } from "../library/Tile";
import { href, type Route } from "../router";
import { atelier, KIND_LABEL, type InboxLot, type LotKind, type LotSummary, type OpenJob, type OpenResult } from "./api";
import "./atelier.css";
import { rememberLot } from "./Mosaic";
import { JobBar, useJobs } from "./jobs";
import { Steps } from "./Steps";

/** Atelier, étape 1 : lots arrivés dans la boîte d'arrivée (à ouvrir) et lots de l'atelier, avec leur avancement ;
 * on y choisit le lot à traiter. */
export function Lots() {
  const [inbox, setInbox] = useState<InboxLot[] | null>(null);
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kick, setKick] = useState(0); // relire les ouvertures en cours tout de suite
  const [opened, setOpened] = useState<{ ids: string[]; result: OpenResult } | null>(null);
  const [kinds, setKinds] = useState<Record<string, LotKind>>({}); // nature choisie pour chaque lot à ouvrir
  const [note, setNote] = useState<string | null>(null);

  const refresh = useCallback(() => {
    atelier.inbox().then(setInbox).catch((e) => setError((e as Error).message));
    atelier
      .lots()
      .then((r) => {
        setLots(r.lots);
        setPlanError(r.plan_error);
      })
      .catch((e) => setError((e as Error).message));
  }, []);

  useEffect(() => {
    refresh();
    const t = window.setInterval(() => atelier.inbox().then(setInbox).catch(() => {}), 15000); // arrivées Syncthing
    return () => window.clearInterval(t);
  }, [refresh]);

  // Ouverture en tâche de fond (homelab#475) : compte rendu dès que le lot est dans l'atelier, pendant que les dates et
  // les miniatures se préparent ; l'avancement se retrouve en revenant sur l'écran.
  const jobs = useJobs((job) => {
    if (job.error) setError(`« ${job.name || "racine"} » : ${job.error}`);
    if (job.result) setOpened({ ids: job.atelier_lots, result: job.result });
    refresh();
  }, kick);
  const opening = (l: InboxLot) => jobs.find((j) => j.lot === l.id && j.running && !j.result);

  const open = async (lot: InboxLot) => {
    setError(null);
    try {
      await atelier.open(lot.id, kinds[lot.id] ?? "scans");
      setKick((k) => k + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toOpen = inbox?.filter((l) => l.files > 0 || l.pending.length > 0 || l.error) ?? [];

  return (
    <>
    <Steps current="lots" version={lots?.length ?? 0} />
    <main className="page at-page at-page-wide">
      <div className="page-head">
        <div>
          <div className="crumb">Atelier</div>
          <h1>Les lots</h1>
          <div className="sub">Choisissez le lot à traiter. Le travail est enregistré au fil de l'eau : on peut revenir ici et reprendre plus tard.</div>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {planError && <p className="error">plan.json illisible, à corriger à la main : {planError}</p>}

      <div className="at-lots-cols">
      <section className="at-section" aria-labelledby="inbox-t">
        <div className="at-section-head">
          <h2 id="inbox-t">Arrivés dans la boîte d'arrivée</h2>
          <span>Ouvrir un lot le déplace dans l'atelier. <a href="#/compte">Recevoir les scans du téléphone</a></span>
        </div>
        {opened && <OpenReport result={opened.result} onClose={() => setOpened(null)} />}
        {inbox === null ? null : toOpen.length === 0 ? (
          <div className="at-empty">Rien de nouveau.</div>
        ) : (
          toOpen.map((l) => (
            <div key={l.id} className="at-inbox col">
              <div className="at-inbox-head">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6.5A1.5 1.5 0 014.5 5H9l2 2.5h8.5A1.5 1.5 0 0121 9v9.5a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 18.5z" />
                </svg>
                <div className="at-grow">
                  <span className="at-name">{l.name ?? "Fichiers posés à la racine"}</span>
                  <span className="at-meta">{inboxMeta(l)}</span>
                  {l.error && <span className="error">{l.error}</span>}
                </div>
                <button className="btn primary" onClick={() => open(l)} disabled={!!opening(l) || !!l.error || l.files === 0}>
                  {opening(l) ? "Ouverture…" : "Ouvrir"}
                </button>
              </div>
              {opening(l) && <JobBar job={opening(l)!} />}
              <div className="at-natures" role="radiogroup" aria-label={`Nature du lot ${l.name ?? "racine"}`}>
                {(Object.keys(KIND_LABEL) as LotKind[]).map((k) => {
                  const on = (kinds[l.id] ?? "scans") === k;
                  return (
                    <label key={k} className={`at-nature${on ? " on" : ""}`}>
                      <input type="radio" name={`kind-${l.id}`} checked={on} onChange={() => setKinds({ ...kinds, [l.id]: k })} />
                      <span className="at-nature-body">
                        <span className="at-nature-name">{KIND_LABEL[k]}</span>
                        <span className="at-nature-sub">{KIND_CARD[k].sub}</span>
                        <ul>
                          {KIND_CARD[k].points.map((pt) => (
                            <li key={pt}>{pt}</li>
                          ))}
                        </ul>
                      </span>
                    </label>
                  );
                })}
              </div>
              <span className="at-meta">Modifiable ensuite, depuis la liste des lots de l'atelier.</span>
            </div>
          ))
        )}
      </section>

      <section className="at-section" aria-labelledby="lots-t">
        <div className="at-section-head">
          <h2 id="lots-t">Lots dans l'atelier</h2>
        </div>
        {note && <p className="at-meta" role="status">{note}</p>}
        {lots === null ? null : lots.length === 0 ? (
          <div className="at-empty">Aucun lot pour l'instant : ouvrez un lot arrivé dans la boîte d'arrivée.</div>
        ) : (
          lots.map((l) => (
            <LotRow key={l.id} lot={l} fresh={!!opened?.ids.includes(l.id)} job={jobs.find((j) => j.atelier_lots.includes(l.id) && j.running)} onChanged={refresh} onNote={setNote} />
          ))
        )}
      </section>
      </div>

    </main>
    </>
  );
}

function inboxMeta(l: InboxLot): string {
  const parts = [photos(l.photos)];
  if (l.pending.length) parts.push(`${fmt(l.pending.length)} fichier(s) en cours de réception, ouverts plus tard`);
  if (l.unsupported.length) parts.push(`${fmt(l.unsupported.length)} non pris en charge`);
  if (l.subfolders.length) parts.push(`sous-dossiers ignorés : ${l.subfolders.join(", ")}`);
  return parts.join(" · ");
}

/** Compte rendu d'une ouverture : la répartition par mois de prise de vue (homelab#480), puis ce qui reste. */
function OpenReport({ result, onClose }: { result: OpenResult; onClose: () => void }) {
  const renamed = Object.entries(result.renamed);
  const one = result.lots.length === 1 ? result.lots[0] : null;
  return (
    <div className="at-report" role="status">
      <div className="at-grow">
        <strong>
          {one
            ? `${photos(one.photos)} ${one.merged ? `ajoutées au lot « ${one.lot} »` : `ouvertes dans « ${one.lot} »`}.`
            : `${photos(result.photos)} réparties sur ${fmt(result.lots.length)} mois :`}
        </strong>
        {!one && (
          <span>
            {result.lots
              .map((o) => `« ${o.lot} » : ${fmt(o.photos)} (${o.merged ? "ajoutées" : "nouveau lot"})`)
              .join(", ")}
            .
          </span>
        )}
        {renamed.length > 0 && <span>Renommés (nom déjà pris) : {renamed.map(([a, b]) => `${a} → ${b}`).join(", ")}.</span>}
        {result.pending.length > 0 && (
          <span>Laissés dans la boîte d'arrivée : {result.pending.map((p) => `${p.name} (${p.reason})`).join(", ")}.</span>
        )}
        {result.unsupported.length > 0 && <span>Non pris en charge, déplacés avec le lot : {result.unsupported.join(", ")}.</span>}
      </div>
      <button className="icon-btn" aria-label="Fermer" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

/** Ce que change la nature d'un lot, en une carte (choix à l'ouverture, maquette 12). */
const KIND_CARD: Record<LotKind, { sub: string; points: string[] }> = {
  scans: {
    sub: "Tirages, diapositives, négatifs photographiés ou scannés.",
    points: ["Recadrage automatique sur les bords", "EXIF d'origine effacé, date du groupe", "Ordre choisi à la main"],
  },
  phone: {
    sub: "Photos prises avec l'appareil : leur date, leur heure et leur GPS sont fiables.",
    points: [
      "Photo entière, pas de recadrage automatique",
      "EXIF d'origine conservé, GPS de la photo prioritaire",
      "Ordre par date de prise de vue · export sans ré-encodage",
    ],
  },
};

const KIND_TITLE: Record<LotKind, string> = {
  scans: "Numérisations : l'EXIF d'origine est effacé à l'export, la date vient du groupe",
  phone: "Photos du téléphone : l'EXIF d'origine est gardé (date et heure, GPS, appareil), le lot est ordonné par date de prise de vue",
};

function LotRow({ lot, fresh, job, onChanged, onNote }: { lot: LotSummary; fresh: boolean; job?: OpenJob; onChanged: () => void; onNote: (t: string | null) => void }) {
  const change = async (kind: LotKind) => {
    try {
      await atelier.setLotKind(lot.id, kind);
      onNote(kind === "phone" ? `« ${lot.name} » : photos du téléphone, EXIF gardé à l'export.` : `« ${lot.name} » : scans, EXIF effacé à l'export.`);
      onChanged();
    } catch (e) {
      onNote((e as Error).message);
    }
  };
  const sortByDate = async () => {
    try {
      await atelier.sortLotByDate(lot.id);
      onNote(`« ${lot.name} » : photos remises dans l'ordre de prise de vue.`);
      onChanged();
    } catch (e) {
      onNote((e as Error).message);
    }
  };
  const done = lot.todo === 0;
  const pct = (n: number) => (lot.total ? (n / lot.total) * 100 : 0);
  const kept = lot.total - lot.discarded;
  return (
    <div className={`at-lot${fresh ? " fresh" : ""}`}>
      <div className="at-cover" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (lot.cover[i] ? <Tile key={i} src={atelier.thumb(lot.cover[i].id, lot.cover[i].v)} /> : <div key={i} className="tile" />))}
      </div>
      <div className="at-grow">
        <div className="at-line">
          <span className="at-name">{lot.name}</span>
          <span className="at-meta">
            {photos(lot.total)}
            {lot.grouped > 0 && ` · ${fmt(lot.grouped)} dans un groupe`}
          </span>
          <select className="at-input at-kind" aria-label={`Nature du lot ${lot.name}`} title={KIND_TITLE[lot.kind]} value={lot.kind} onChange={(e) => change(e.target.value as LotKind)}>
            {(Object.keys(KIND_LABEL) as LotKind[]).map((k) => (
              <option key={k} value={k}>{KIND_LABEL[k]}</option>
            ))}
          </select>
          {lot.kind === "phone" && (
            <button className="btn small" onClick={sortByDate} title="Remet les photos dans l'ordre de leur date de prise de vue (EXIF)">
              Ordre par date
            </button>
          )}
        </div>
        <div className="at-bar" role="img" aria-label={`${lot.checked} validées, ${lot.discarded} mises de côté, ${lot.todo} à retoucher`}>
          <div style={{ width: `${pct(lot.checked)}%` }} />
          <div className="discarded" style={{ width: `${pct(lot.discarded)}%` }} />
        </div>
        <span className="at-meta">
          {done ? `Les ${fmt(kept)} photos gardées sont validées` : `${fmt(lot.checked)} validées sur ${fmt(kept)}`}
          {lot.discarded > 0 && ` · ${fmt(lot.discarded)} mises de côté`}
          {lot.errors > 0 && <span className="error"> · {lot.errors} JSON illisible(s)</span>}
        </span>
        {job && <JobBar job={job} />}
      </div>
      {done ? (
        <div className="at-row">
          <a className="btn" href={href({ name: "atelier-lot", id: lot.id })} title="Trier : sens, ordre, mise de côté (Retoucher reste accessible ensuite)" onClick={() => rememberLot(lot.id)}>
            Revoir
          </a>
          <a className="btn primary" href={href({ name: "atelier-group" })} title="Regrouper : toutes les photos sont validées" onClick={() => rememberLot(lot.id)}>
            Regrouper
          </a>
        </div>
      ) : (
        <a className="btn primary" href={href(resume(lot))} title={resumeTitle(lot)} onClick={() => rememberLot(lot.id)}>
          Traiter le lot
        </a>
      )}
    </div>
  );
}

/** « Traiter le lot » (lot avec des photos à valider) reprend là où on s'est arrêté : rien de validé → Trier ; sinon →
 * Retoucher, à la première. Un lot entièrement validé affiche à la place « Revoir » (Trier) et « Regrouper ». */
function resume(lot: LotSummary): Route {
  if (lot.todo > 0 && lot.checked === 0) return { name: "atelier-lot", id: lot.id };
  if (lot.todo > 0) return { name: "atelier-edit", id: lot.id, n: lot.next ?? 0 };
  return { name: "atelier-group" };
}

function resumeTitle(lot: LotSummary): string {
  if (lot.todo > 0 && lot.checked === 0) return "Trier : sens, ordre, mise de côté";
  if (lot.todo > 0) return `Retoucher, à partir de la photo ${(lot.next ?? 0) + 1}`;
  return "Regrouper : toutes les photos sont validées (Trier et Retoucher restent accessibles dans la barre des étapes)";
}
