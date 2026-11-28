import { useCallback, useEffect, useState } from "react";
import { fmt, photos } from "../library/api";
import { Tile } from "../library/Tile";
import { href } from "../router";
import { atelier, type InboxLot, type LotSummary, type OpenResult } from "./api";
import "./atelier.css";
import { Steps } from "./Steps";

/** Atelier, étape 1 : lots arrivés dans la boîte d'arrivée (à ouvrir) et lots de l'atelier, avec leur avancement ;
 * on y choisit le lot à traiter. */
export function Lots() {
  const [inbox, setInbox] = useState<InboxLot[] | null>(null);
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [opened, setOpened] = useState<{ id: string; result: OpenResult } | null>(null);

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

  const open = async (lot: InboxLot) => {
    setOpening(lot.id);
    setError(null);
    try {
      const result = await atelier.open(lot.id);
      const r = await atelier.lots();
      setLots(r.lots);
      setOpened({ id: r.lots.find((l) => l.name === result.lot)?.id ?? "", result });
      setInbox(await atelier.inbox());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOpening(null);
    }
  };

  const toOpen = inbox?.filter((l) => l.files > 0 || l.pending.length > 0 || l.error) ?? [];
  const checked = lots?.reduce((n, l) => n + l.checked, 0) ?? 0;
  const ungrouped = lots?.reduce((n, l) => n + l.ungrouped, 0) ?? 0;

  return (
    <>
    <Steps current="lots" version={lots?.length ?? 0} />
    <main className="page at-page">
      <div className="page-head">
        <div>
          <div className="crumb">Atelier</div>
          <h1>Les lots</h1>
          <div className="sub">Choisissez un lot : trier (sens, ordre, mise de côté), retoucher photo par photo, puis regrouper et exporter.</div>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      {planError && <p className="error">plan.json illisible, à corriger à la main : {planError}</p>}

      <section className="at-section" aria-labelledby="inbox-t">
        <div className="at-section-head">
          <h2 id="inbox-t">Arrivés dans la boîte d'arrivée</h2>
          <span>Ouvrir un lot le déplace dans l'atelier.</span>
        </div>
        {opened && <OpenReport result={opened.result} lotId={opened.id} onClose={() => setOpened(null)} />}
        {inbox === null ? null : toOpen.length === 0 ? (
          <div className="at-empty">Rien de nouveau.</div>
        ) : (
          toOpen.map((l) => (
            <div key={l.id} className="at-inbox">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6.5A1.5 1.5 0 014.5 5H9l2 2.5h8.5A1.5 1.5 0 0121 9v9.5a1.5 1.5 0 01-1.5 1.5h-15A1.5 1.5 0 013 18.5z" />
              </svg>
              <div className="at-grow">
                <span className="at-name">{l.name ?? "Fichiers posés à la racine"}</span>
                <span className="at-meta">{inboxMeta(l)}</span>
                {l.error && <span className="error">{l.error}</span>}
              </div>
              <button className="btn primary" onClick={() => open(l)} disabled={!!opening || !!l.error || l.files === 0}>
                {opening === l.id ? "Ouverture…" : "Ouvrir"}
              </button>
            </div>
          ))
        )}
      </section>

      <section className="at-section" aria-labelledby="lots-t">
        <div className="at-section-head">
          <h2 id="lots-t">Lots dans l'atelier</h2>
        </div>
        {lots === null ? null : lots.length === 0 ? (
          <div className="at-empty">Aucun lot pour l'instant : ouvrez un lot arrivé dans la boîte d'arrivée.</div>
        ) : (
          lots.map((l) => <LotRow key={l.id} lot={l} fresh={opened?.id === l.id} />)
        )}
      </section>

      {lots && lots.length > 0 && (
        <div className="at-foot">
          <strong>{checked > 1 ? `${fmt(checked)} photos vérifiées` : `${checked} photo vérifiée`}</strong>
          {ungrouped > 0 && `, dont ${fmt(ungrouped)} pas encore dans un groupe`}. Les groupes sont communs à tous les lots.
          <a className="btn" href={href({ name: "atelier-group" })}>
            Regrouper
          </a>
        </div>
      )}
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

function OpenReport({ result, lotId, onClose }: { result: OpenResult; lotId: string; onClose: () => void }) {
  const renamed = Object.entries(result.renamed);
  return (
    <div className="at-report" role="status">
      <div className="at-grow">
        <strong>
          {photos(result.photos)} {result.merged ? `ajoutées au lot « ${result.lot} »` : `ouvertes dans « ${result.lot} »`}.
        </strong>
        {renamed.length > 0 && <span>Renommés (nom déjà pris) : {renamed.map(([a, b]) => `${a} → ${b}`).join(", ")}.</span>}
        {result.pending.length > 0 && (
          <span>Laissés dans la boîte d'arrivée : {result.pending.map((p) => `${p.name} (${p.reason})`).join(", ")}.</span>
        )}
        {result.unsupported.length > 0 && <span>Non pris en charge, déplacés avec le lot : {result.unsupported.join(", ")}.</span>}
      </div>
      {lotId && (
        <a className="btn primary" href={href({ name: "atelier-lot", id: lotId })}>
          Trier
        </a>
      )}
      <button className="icon-btn" aria-label="Fermer" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

function LotRow({ lot, fresh }: { lot: LotSummary; fresh: boolean }) {
  const done = lot.todo === 0;
  const pct = (n: number) => (lot.total ? (n / lot.total) * 100 : 0);
  const kept = lot.total - lot.discarded;
  return (
    <div className={`at-lot${fresh ? " fresh" : ""}`}>
      <div className="at-cover" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (lot.cover[i] ? <Tile key={i} src={atelier.thumb(lot.cover[i])} /> : <div key={i} className="tile" />))}
      </div>
      <div className="at-grow">
        <div className="at-line">
          <span className="at-name">{lot.name}</span>
          <span className="at-meta">
            {photos(lot.total)}
            {lot.grouped > 0 && ` · ${fmt(lot.grouped)} dans un groupe`}
          </span>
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
      </div>
      <a className={`btn${done ? "" : " primary"}`} href={href({ name: "atelier-lot", id: lot.id })}>
        Trier
      </a>
      <a className="btn" href={href({ name: "atelier-edit", id: lot.id, n: done ? 0 : lot.next ?? 0 })}>
        {done || lot.checked === 0 ? "Retoucher" : `Retoucher à partir de la photo ${(lot.next ?? 0) + 1}`}
      </a>
    </div>
  );
}
