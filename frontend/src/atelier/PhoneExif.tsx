import { useState } from "react";
import { MiniMap } from "../library/MiniMap";
import { formatGroupDate, sharedMeta, type AtelierPhoto } from "./api";
import { PhotoMeta } from "./PhotoMeta";

export const fmtTaken = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })} à ${d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
};
const coord = (v: number) => v.toLocaleString("fr-FR", { maximumFractionDigits: 5 });

/** Photo du téléphone, étape Retoucher (homelab#477) : son EXIF fait foi et s'affiche en lecture seule (prise de vue,
 * position, appareil, dimensions). « Modifier » ouvre la saisie de la date et du lieu, qui remplacent l'EXIF à l'export.
 * Les scans, eux, se saisissent directement (`PhotoMeta`). */
export function PhoneExif(p: { photo: AtelierPhoto; disabled: boolean; asIs: boolean; onSave: (patch: Pick<AtelierPhoto, "date" | "place" | "geo">) => void }) {
  const { photo } = p;
  const g = sharedMeta(photo); // valeurs du groupe, ou gardées de l'ancien
  const x = photo.exif;
  const own = !!(photo.date || photo.place);
  const [editing, setEditing] = useState(false);
  const gps = x && x.lat !== null && x.lon !== null ? { lat: x.lat, lon: x.lon } : null;
  const mpx = x?.width && x.height ? ` (${(Math.round((x.width * x.height) / 1e5) / 10).toLocaleString("fr-FR")} Mpx)` : "";

  return (
    <>
      <div className="at-block at-phone">
        <div className="at-row">
          <h2>Photo du téléphone</h2>
          <div className="at-grow" />
          {!editing && (
            <button className="btn small" disabled={p.disabled} onClick={() => setEditing(true)} title="Saisir une autre date ou un autre lieu, qui remplaceront l'EXIF à l'export">
              Modifier
            </button>
          )}
        </div>
        <dl className="at-exif">
          <dt>Prise de vue</dt>
          <dd>{photo.taken ? fmtTaken(photo.taken) : g.date ? `pas de date dans l'EXIF : celle du groupe (${formatGroupDate(g.date)})` : "pas de date dans l'EXIF"}</dd>
          <dt>Position</dt>
          <dd>{gps ? `${coord(gps.lat)}, ${coord(gps.lon)}` : g.place ? `pas de GPS : celle du lieu du groupe (${g.place})` : "pas de GPS"}</dd>
          <dt>Appareil</dt>
          <dd>{x?.camera ?? "—"}</dd>
          <dt>Dimensions</dt>
          <dd>{x?.width && x.height ? `${x.width} × ${x.height} px${mpx}` : "—"}</dd>
        </dl>
        {gps && !editing && <MiniMap lat={gps.lat} lon={gps.lon} />}
        {own && !editing && (
          <span className="at-meta at-exif-own">
            Modifié pour cette photo : {[photo.date && formatGroupDate(photo.date), photo.place].filter(Boolean).join(" · ")}
            {photo.geo ? " (coordonnées du lieu à la place du GPS)" : ""}
          </span>
        )}
        <span className="at-meta">
          {p.asIs
            ? "L'EXIF d'origine est gardé ; le fichier sera copié tel quel, sans ré-encodage (un sens corrigé passe par l'orientation EXIF)."
            : "L'EXIF d'origine est gardé ; le recadrage ou le noir et blanc ré-encode l'image."}
        </span>
      </div>

      {editing && (
        <>
          <PhotoMeta
            key={`${photo.id}-${photo.date}-${photo.place}-${photo.geo?.lat}`}
            photo={photo}
            disabled={p.disabled}
            onSave={p.onSave}
            base={{
              date: photo.taken ? photo.taken.slice(0, 10) : g.date,
              place: g.place,
              geo: gps ?? g.geo,
              hint: photo.taken ? `Date de l'EXIF : ${fmtTaken(photo.taken)}.` : g.date ? `Date du groupe : ${formatGroupDate(g.date)}.` : "Pas de date dans l'EXIF.",
              restore: "Remettre l'EXIF",
            }}
          />
          <div className="at-row">
            <button className="btn small" onClick={() => setEditing(false)}>Fermer</button>
          </div>
        </>
      )}
    </>
  );
}
