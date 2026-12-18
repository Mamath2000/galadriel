import { useState } from "react";
import { MONTHS } from "../library/api";
import { MiniMap } from "../library/MiniMap";
import { dateFields, formatGroupDate, groupDate, sharedMeta, type AtelierPhoto, type Geo } from "./api";
import { PlaceInput, type PlaceValue } from "./PlaceInput";

type Precision = "year" | "month" | "day";
const PRECISIONS: { value: Precision; label: string }[] = [
  { value: "year", label: "Année" },
  { value: "month", label: "Mois" },
  { value: "day", label: "Jour" },
];

const num = (v: string): number | null => {
  const t = v.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/** Date, lieu et position d'une photo (même présentation que l'éditeur de la bibliothèque, maquette 13) : ceux du groupe
 * tant qu'on n'en donne pas d'autres, sinon les siens (« date propre »). `Reprendre ceux du groupe` les efface.
 * La date de l'atelier va jusqu'au jour : le mois et le jour inconnus s'écrivent `xx`. */
export function PhotoMeta(p: {
  photo: AtelierPhoto;
  disabled: boolean;
  onSave: (patch: Pick<AtelierPhoto, "date" | "place" | "geo">) => void;
  /** Valeurs de départ à la place de celles du groupe : l'EXIF d'une photo du téléphone (homelab#477). */
  base?: { date: string | null; place: string | null; geo: Geo | null; hint: string; restore: string };
}) {
  const g = p.photo.group;
  const shared = sharedMeta(p.photo);
  const from = p.photo.inherited?.date ? "gardée de l'ancien groupe" : g ? `du groupe « ${g.name} »` : "";
  const hint = shared.date ? `Date ${from} : ${formatGroupDate(shared.date)}.` : "Pas de date : facultative, le groupe en donnera une.";
  const base = p.base ?? (g ? { date: shared.date, place: shared.place, geo: shared.geo, hint, restore: "Reprendre ceux du groupe" } : null);
  const own = !!(p.photo.date || p.photo.place);
  const [y0, m0, d0] = dateFields(p.photo.date ?? base?.date ?? null);
  const [year, setYear] = useState(y0);
  const [month, setMonth] = useState(m0);
  const [day, setDay] = useState(d0);
  const [precision, setPrecision] = useState<Precision>(d0 ? "day" : m0 ? "month" : "year");
  const first: PlaceValue = p.photo.place ? { place: p.photo.place, geo: p.photo.geo } : { place: base?.place ?? "", geo: base?.geo ?? null };
  const [place, setPlace] = useState<PlaceValue>(first);
  const [lat, setLat] = useState(first.geo ? String(first.geo.lat) : "");
  const [lon, setLon] = useState(first.geo ? String(first.geo.lon) : "");

  const iso = groupDate(year, precision === "year" ? "" : month, precision === "day" ? day : "");
  const la = num(lat);
  const lo = num(lon);
  const bad = Number.isNaN(la) || Number.isNaN(lo) || (la !== null && (la < -90 || la > 90)) || (lo !== null && (lo < -180 || lo > 180)) || (la === null) !== (lo === null);
  const geo: Geo | null = !bad && la !== null && lo !== null ? { lat: la, lon: lo, id: place.geo?.id ?? null, label: place.geo?.label ?? null } : null;
  const pl = place.place.trim() || null;
  const was = { date: p.photo.date ?? base?.date ?? null, place: p.photo.place ?? base?.place ?? null, geo: p.photo.geo ?? base?.geo ?? null };
  const changed = iso !== was.date || pl !== was.place || (geo?.lat ?? null) !== (was.geo?.lat ?? null) || (geo?.lon ?? null) !== (was.geo?.lon ?? null);
  // Année laissée vide : pas de date propre (celle du groupe, s'il en a une). Le lieu s'enregistre sans date.
  const undated = !year.trim();
  const valid = (!!iso || undated) && !bad;

  const save = () => {
    if (changed && valid && !p.disabled) p.onSave({ date: iso, place: pl, geo: pl ? geo : null });
  };

  return (
    <>
      <h2>Date de prise de vue</h2>
      <div className="pe-block">
        <div className="pe-seg" role="radiogroup" aria-label="Précision de la date">
          {PRECISIONS.map((o) => (
            <label key={o.value} className={precision === o.value ? "on" : ""}>
              <input type="radio" name="precision" checked={precision === o.value} disabled={p.disabled} onChange={() => setPrecision(o.value)} />
              {o.label}
            </label>
          ))}
        </div>
        <div className="pe-row">
          <label className="pe-f">
            Année
            <input className="pe-field" inputMode="numeric" value={year} disabled={p.disabled} onChange={(e) => setYear(e.target.value)} style={{ width: 78 }} />
          </label>
          {precision !== "year" && (
            <label className="pe-f">
              Mois
              <select className="pe-field" value={month} disabled={p.disabled} onChange={(e) => setMonth(e.target.value)} style={{ width: 122 }}>
                <option value="">—</option>
                {MONTHS.map((m, i) => (
                  <option key={m} value={String(i + 1).padStart(2, "0")}>{m}</option>
                ))}
              </select>
            </label>
          )}
          {precision === "day" && (
            <label className="pe-f">
              Jour
              <input className="pe-field" inputMode="numeric" value={day} disabled={p.disabled} onChange={(e) => setDay(e.target.value)} style={{ width: 56 }} />
            </label>
          )}
        </div>
        <span className="pe-hint">
          {p.photo.date || !base ? "Date propre à cette photo." : base.hint}
        </span>
      </div>

      <h2>Lieu et position</h2>
      <div className="pe-block">
        <PlaceInput
          label="Lieu"
          value={place}
          disabled={p.disabled}
          onEnter={save}
          onChange={(v) => {
            setPlace(v);
            setLat(v.geo ? String(v.geo.lat) : "");
            setLon(v.geo ? String(v.geo.lon) : "");
          }}
        />
        <MiniMap lat={bad ? null : la} lon={bad ? null : lo} />
        <div className="pe-row">
          <label className="pe-f grow">
            Latitude
            <input className="pe-field" inputMode="decimal" value={lat} disabled={p.disabled} onChange={(e) => setLat(e.target.value)} />
          </label>
          <label className="pe-f grow">
            Longitude
            <input className="pe-field" inputMode="decimal" value={lon} disabled={p.disabled} onChange={(e) => setLon(e.target.value)} />
          </label>
        </div>
        <span className="pe-hint">
          {p.base
            ? "Les coordonnées viennent du lieu choisi (GeoNames) ; enregistrées, elles remplacent le GPS de la photo à l'export."
            : "Les coordonnées viennent du lieu choisi (GeoNames) ; une photo qui porte son GPS le garde à l'export."}
        </span>
        {!valid && <span className="error">{!iso && !undated ? "Année : 4 chiffres." : "Latitude et longitude : deux nombres valides, ou aucun."}</span>}
        {(changed || own) && (
          <div className="pe-row">
            <button className="btn small primary" disabled={!changed || !valid || p.disabled} onClick={save}>
              Enregistrer pour cette photo
            </button>
            {own && (
              <button className="btn small" disabled={p.disabled} onClick={() => p.onSave({ date: null, place: null, geo: null })}>
                {base?.restore ?? "Reprendre ceux du groupe"}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
