import { useEffect, useRef, useState } from "react";
import { photos as nPhotos } from "../library/api";
import { useKnownTags } from "../library/tags";
import { atelier, dateFields, formatGroupDate, groupDate, PRESETS, presetOf, type CropRatio, type Group, type Preset, type RetouchOptions, type StartBody } from "./api";
import { PlaceInput, type PlaceValue } from "./PlaceInput";
import { TagZone } from "./TagZone";

const PRESET_TEXT: Record<Preset, { name: string; sub: string }> = {
  phone: { name: "Téléphone", sub: "EXIF conservé, image entière, pas de détection" },
  scans: { name: "Numérisation", sub: "EXIF effacé, bords détectés, format reconnu" },
};
const CROPS: { value: RetouchOptions["crop"]; name: string; sub: string }[] = [
  { value: "fixed", name: "Fixe", sub: "la proportion est conservée" },
  { value: "free", name: "Dynamique", sub: "quatre coins libres" },
];
const RATIOS: (CropRatio | null)[] = [null, "3:2", "4:3", "1:1", "16:9"];

/** Options d'un groupe, au début de sa retouche (homelab#487) : toutes facultatives, elles valent pour toutes ses photos.
 * À l'ouverture : celles du groupe s'il en a, sinon le dernier préréglage choisi dans le lot, sinon Téléphone. */
export function OptionsDialog(p: { group: Group; preset: Preset | null; onClose: () => void; onStarted: (g: Group) => void }) {
  const g = p.group;
  const [options, setOptions] = useState<RetouchOptions>(g.options ?? PRESETS[p.preset ?? "phone"]);
  const typed = g.date_origin === "group" ? g.date : null; // une date héritée est montrée, jamais enregistrée
  const [[year, month, day], setDate] = useState(() => dateFields(typed));
  const [label, setLabel] = useState(g.label ?? "");
  const [place, setPlace] = useState<PlaceValue>({ place: g.place ?? "", geo: g.geo });
  const [tags, setTags] = useState(g.tags);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = useKnownTags(true);
  const submit = useRef<HTMLButtonElement>(null);

  const erase = options.exif === "erase";
  const set = (patch: Partial<RetouchOptions>) => setOptions((o) => ({ ...o, ...patch }));
  const date = groupDate(year, month, day);
  const dateBad = !date && [year, month, day].some((v) => v.trim());
  const inherited = !typed && g.date && !(erase && g.date_origin === "exif") ? g.date : null;
  const ghost = dateFields(inherited);

  const close = useRef(p.onClose);
  close.current = () => !busy && p.onClose();
  useEffect(() => {
    submit.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const field = (e.target as HTMLElement).closest<HTMLElement>("input:not([type=checkbox], [type=radio]), select");
      if (field) field.blur(); // Échap quitte d'abord le champ
      else close.current();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || dateBad) return;
    // EXIF effacé : la date et le lieu sont toujours écrits ; conservé : la date seulement si on l'a saisie et demandé.
    const final: RetouchOptions = { ...options, write_date: erase || (!!date && options.write_date), gps: erase ? "replace" : options.gps };
    const body: StartBody = { options: final, preset: presetOf(final) };
    const name = label.trim() || null;
    const where = place.place.trim() || null;
    if (name !== g.label) body.label = name;
    if (date !== typed) body.date = date;
    if (where !== g.place || place.geo?.lat !== g.geo?.lat || place.geo?.lon !== g.geo?.lon) {
      body.place = where;
      body.geo = where ? place.geo : null;
    }
    if (tags !== g.tags) body.tags = tags;
    setBusy(true);
    setError(null);
    try {
      p.onStarted(await atelier.startGroup(g.id, body));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const preset = presetOf(options);
  const ratioName = (r: CropRatio | null) => r ?? (options.detect ? "Format reconnu" : "Image entière");
  const frame = options.detect
    ? options.crop === "free"
      ? "quatre coins posés sur les bords détectés"
      : `cadre posé dans les bords détectés, ${options.ratio ? `en ${options.ratio}` : "au format reconnu"}`
    : options.crop === "free"
      ? "quatre coins libres, image entière au départ"
      : options.ratio
        ? `cadre ${options.ratio}`
        : "image entière";
  const dateInput = (i: 0 | 1 | 2, name: string, width: number) => (
    <input
      className="at-input"
      style={{ width }}
      inputMode="numeric"
      aria-label={name}
      placeholder={ghost[i] || name.toLowerCase()}
      value={[year, month, day][i]}
      onChange={(e) => setDate([year, month, day].map((v, k) => (k === i ? e.target.value : v)) as [string, string, string])}
    />
  );

  return (
    <div className="dialog-backdrop">
      <form className="dialog at-options" role="dialog" aria-modal="true" aria-labelledby="at-options-title" onSubmit={start}>
        <div className="tp-head">
          <div>
            <h2 id="at-options-title">Retoucher « {g.name} »</h2>
            <p className="dialog-sub">{nPhotos(g.photos.length)}. Ces options valent pour tout le groupe, toutes sont facultatives.</p>
          </div>
          <button type="button" className="icon-btn" aria-label="Fermer" onClick={() => close.current()}>×</button>
        </div>

        <div className="at-options-body">
          <div className="at-natures" role="radiogroup" aria-label="Préréglage">
            {(Object.keys(PRESET_TEXT) as Preset[]).map((k) => (
              <label key={k} className={`at-nature${preset === k ? " on" : ""}`}>
                <input type="radio" name="preset" checked={preset === k} onChange={() => setOptions(PRESETS[k])} />
                <span className="at-nature-body">
                  <span className="at-nature-name">{PRESET_TEXT[k].name}</span>
                  <span className="at-nature-sub">{PRESET_TEXT[k].sub}</span>
                </span>
              </label>
            ))}
          </div>

          <div className="at-options-cols">
            <div className="at-options-col">
              <section>
                <h3>EXIF d'origine</h3>
                <label className="at-check">
                  <input type="checkbox" checked={erase} onChange={(e) => set({ exif: e.target.checked ? "erase" : "keep" })} />
                  Effacer l'EXIF
                </label>
                <span className="at-meta">
                  {erase ? "Seules les valeurs saisies ici et sur les photos seront écrites." : "Date, heure, GPS et appareil d'origine restent dans les photos."}
                </span>
              </section>
              <section>
                <h3>Cadre</h3>
                <div className="at-options-crops" role="radiogroup" aria-label="Forme du cadre">
                  {CROPS.map((c) => (
                    <label key={c.value} className={`at-nature${options.crop === c.value ? " on" : ""}`}>
                      <input type="radio" name="crop" checked={options.crop === c.value} onChange={() => set({ crop: c.value, ratio: null })} />
                      <span className="at-nature-body">
                        <span className="at-nature-name">{c.name}</span>
                        <span className="at-nature-sub">{c.sub}</span>
                      </span>
                    </label>
                  ))}
                </div>
                {options.crop === "fixed" && (
                  <div className="pe-chips" role="radiogroup" aria-label="Format">
                    {RATIOS.map((r) => (
                      <label key={r ?? "auto"} className={`pe-chip${options.ratio === r ? " on" : ""}`}>
                        <input type="radio" name="ratio" checked={options.ratio === r} onChange={() => set({ ratio: r })} />
                        {ratioName(r)}
                      </label>
                    ))}
                  </div>
                )}
                <label className="at-check">
                  <input type="checkbox" checked={options.detect} onChange={(e) => set({ detect: e.target.checked })} />
                  Détecter les bords de la photo
                </label>
              </section>
            </div>

            <div className="at-options-col">
              <section>
                <h3><label htmlFor="at-options-name">Nom du groupe</label></h3>
                <input id="at-options-name" className="at-input" value={label} maxLength={80} autoComplete="off" placeholder={g.label ? "" : g.name} onChange={(e) => setLabel(e.target.value)} />
              </section>
              <section>
                <h3>Date de l'événement</h3>
                <div className="at-row">
                  {dateInput(2, "Jour", 64)}
                  {dateInput(1, "Mois", 68)}
                  {dateInput(0, "Année", 84)}
                  <span className={dateBad ? "error" : "at-meta"}>
                    {dateBad
                      ? "Date incomplète ou inconnue : l'année au moins."
                      : date
                        ? formatGroupDate(date)
                        : inherited
                          ? `${formatGroupDate(inherited)}, date de la 1re photo`
                          : erase
                            ? "facultative ; l'EXIF d'un scan donne le jour du scan"
                            : "facultative"}
                  </span>
                </div>
                {!erase && (
                  <label className="at-check" title={date ? undefined : "Saisissez d'abord une date"}>
                    <input type="checkbox" checked={!!date && options.write_date} disabled={!date} onChange={(e) => set({ write_date: e.target.checked })} />
                    Écrire cette date dans les photos
                  </label>
                )}
              </section>
              <section>
                <h3>Lieu</h3>
                <PlaceInput value={place} onChange={setPlace} />
                {erase ? (
                  <span className="at-meta">L'EXIF est effacé : le GPS du lieu est écrit dans toutes les photos.</span>
                ) : (
                  <div className="at-row" role="radiogroup" aria-label="Écriture du GPS">
                    <label className="at-check">
                      <input type="radio" name="gps" checked={options.gps === "missing"} onChange={() => set({ gps: "missing" })} />
                      GPS seulement s'il manque
                    </label>
                    <label className="at-check">
                      <input type="radio" name="gps" checked={options.gps === "replace"} onChange={() => set({ gps: "replace" })} />
                      Remplacer le GPS
                    </label>
                  </div>
                )}
              </section>
              <section>
                <h3>Tags</h3>
                <TagZone id="options" value={tags} onChange={setTags} known={known} />
              </section>
            </div>
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        <div className="dialog-actions at-options-foot">
          <span className="at-meta">
            Au départ : {frame}. À l'export : {erase ? "EXIF effacé, photos ré-encodées" : "EXIF conservé, copie sans ré-encodage si la photo n'est pas retouchée"}.
          </span>
          <button type="button" className="btn" disabled={busy} onClick={() => close.current()}>Annuler</button>
          <button ref={submit} className="btn primary" disabled={busy || dateBad}>{busy ? "Enregistrement…" : "Commencer la retouche"}</button>
        </div>
      </form>
    </div>
  );
}
