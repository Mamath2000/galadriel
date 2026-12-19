import { photos as nPhotos } from "../library/api";
import type { AtelierPhoto } from "./api";

/** Zone d'attente (homelab#491) : photos sorties de leur groupe, à reposer dans un autre. Réduite à une ligne tant qu'elle
 * est vide. Le choix des propriétés vaut aussi pour un déplacement direct et une fusion. */
export function Tray(p: {
  photos: AtelierPhoto[];
  from: (photo: AtelierPhoto) => string; // nom du groupe quitté
  tile: (photo: AtelierPhoto) => React.ReactNode;
  drop: React.HTMLAttributes<HTMLElement>;
  over: boolean;
  keep: boolean;
  onKeep: (keep: boolean) => void;
}) {
  const n = p.photos.length;
  return (
    <section className={`at-tray${p.over ? " drop" : ""}`} aria-label="Zone d'attente" {...p.drop}>
      <div className="at-tray-head">
        <h2>Zone d'attente</h2>
        <span className="at-meta">{n ? `${nPhotos(n)} à reposer dans un groupe, pas exportée${n > 1 ? "s" : ""} d'ici là` : "Vide : glissez ici des photos à sortir de leur groupe"}</span>
        <div className="at-grow" />
        <span className="at-meta" id="at-keep">Photos déplacées ou fusionnées :</span>
        <div className="seg at-seg" role="radiogroup" aria-labelledby="at-keep">
          <label className={p.keep ? "on" : ""} title="Elles gardent la date, le lieu et les tags du groupe qu'elles quittent">
            <input type="radio" name="keep" checked={p.keep} onChange={() => p.onKeep(true)} />
            Garder leurs propriétés
          </label>
          <label className={!p.keep ? "on" : ""} title="Elles prennent la date, le lieu et les tags du groupe d'arrivée, sauf ce qui est saisi sur elles">
            <input type="radio" name="keep" checked={!p.keep} onChange={() => p.onKeep(false)} />
            Prendre celles du groupe
          </label>
        </div>
      </div>
      {n > 0 && (
        <div className="at-tray-photos">
          {p.photos.map((x) => (
            <div key={x.id} className="at-tray-photo">
              {p.tile(x)}
              <span className="at-meta" title={`Vient de « ${p.from(x)} »`}>{p.from(x)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
