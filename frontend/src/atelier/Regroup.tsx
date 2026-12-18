import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmt, photos as nPhotos, type TagRef } from "../library/api";
import { useKnownTags, type KnownTag } from "../library/tags";
import { href } from "../router";
import { atelier, commonDate, formatGroupDate, groupDate, photoTransform, type AtelierPhoto, type Geo, type Group, type LotSummary } from "./api";
import "./atelier.css";
import { DateHead, useDateView } from "./dates";
import { Steps } from "./Steps";
import { PlaceInput, type PlaceValue } from "./PlaceInput";
import { TagZone } from "./TagZone";

/** Atelier, étape 4 : photos vérifiées à gauche (sélection), groupes à droite (création, affectation). Les lots qui
 * ont encore des photos non validées à l'étape Retoucher peuvent être validés d'un coup. */
export function Regroup() {
  const [list, setList] = useState<AtelierPhoto[] | null>(null);
  const [pending, setPending] = useState<LotSummary[]>([]); // lots avec des photos à valider
  const [groups, setGroups] = useState<Group[]>([]);
  const [planError, setPlanError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lot, setLot] = useState(""); // "" : tous les lots
  const [ungroupedOnly, setUngroupedOnly] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [keep, setKeep] = useState(true); // les photos déplacées gardent les valeurs de leur ancien groupe
  const [editing, setEditing] = useState<string | null>(null); // groupe dont on modifie le lieu et les tags
  const known = useKnownTags(true);

  // Rechargement le plus récent, et actions en cours : une réponse dépassée n'efface pas ce qui est affiché.
  const seq = useRef(0);
  const inFlight = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [ph, pl, ls] = await Promise.all([atelier.photos("checked"), atelier.plan(), atelier.lots()]);
      if (n !== seq.current || inFlight.current > 0) return;
      setList(ph.photos);
      setPending(ls.lots.filter((l) => l.todo > 0));
      setGroups(pl.groups);
      setPlanError(pl.plan_error);
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  const lots = useMemo(() => [...new Set(list?.map((p) => p.lot_name) ?? [])], [list]);
  const visible = useMemo(
    () => (list ?? []).filter((p) => (!lot || p.lot_name === lot) && (!ungroupedOnly || !p.group || p.group.start)),
    [list, lot, ungroupedOnly],
  );
  const dates = useDateView(); // lots « téléphone » : intertitres par date (homelab#476)
  const sections = useMemo(() => {
    const out = new Map<string, AtelierPhoto[]>();
    for (const p of visible) out.set(p.lot_name, [...(out.get(p.lot_name) ?? []), p]);
    return [...out];
  }, [visible]);
  // La sélection suit l'ordre d'affichage (lot puis nom) : c'est l'ordre d'ajout au groupe.
  const picked = visible.filter((p) => selected.has(p.id));
  const chosen = picked.map((p) => p.id);
  // Seulement si la question se pose : des photos choisies ont une date, un lieu ou des tags donnés par un groupe.
  const typed = new Set(groups.filter((g) => g.date_origin === "group" || g.place || g.tags.length).map((g) => g.id));
  const asksKeep = picked.some((p) => p.inherited || (p.group && typed.has(p.group.id)));
  const starts = groups.filter((g) => g.start && g.photos.length > g.unchecked); // où il reste des photos vérifiées
  const others = groups.filter((g) => !g.start);

  const pick = (p: AtelierPhoto, e: React.MouseEvent) => {
    const next = new Set(selected);
    if (e.shiftKey && anchor) {
      const a = visible.findIndex((x) => x.id === anchor);
      const b = visible.findIndex((x) => x.id === p.id);
      if (a >= 0 && b >= 0) for (const x of visible.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x.id);
    } else if (next.has(p.id)) next.delete(p.id);
    else next.add(p.id);
    setSelected(next);
    setAnchor(p.id);
  };

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setSelected(new Set(visible.map((p) => p.id)));
      } else if (e.key === "Escape") setSelected(new Set());
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [visible]);

  /** Action sur le plan : l'écran se débloque dès la réponse, la liste se resynchronise ensuite sans attendre (homelab#479) ;
   * en cas d'erreur, l'état du serveur revient. */
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    inFlight.current++;
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      inFlight.current--;
      setBusy(false);
      void reload();
    }
  };

  const checkLot = async (l: LotSummary) => {
    let skipped = 0;
    if ((await run(async () => void ({ skipped } = await atelier.checkLot(l.id)))) && skipped)
      setError(`« ${l.name} » : ${nPhotos(skipped)} à valider dans des groupes dont les options restent à choisir (Retoucher).`);
  };

  /** Ajout au groupe affiché tout de suite : photos rattachées au groupe, retirées de leur ancien groupe. */
  const assign = (g: Group) => {
    const ids = chosen;
    const moved = new Set(ids);
    const tag = { id: g.id, name: g.name, start: g.start, date: g.date, place: g.place, geo: g.geo, tags: g.tags };
    setList((l) => l && l.map((p) => (moved.has(p.id) ? { ...p, group: tag } : p)));
    setGroups((gs) =>
      gs.map((x) =>
        x.id === g.id
          ? { ...x, photos: [...x.photos, ...ids.filter((id) => !x.photos.includes(id))] }
          : { ...x, photos: x.photos.filter((id) => !moved.has(id)) },
      ),
    );
    setSelected(new Set());
    return run(() => atelier.addToGroup(g.id, ids, keep));
  };

  const remove = (g: Group) => {
    if (g.photos.length && !confirm(`Supprimer le groupe « ${g.name} » ? Ses ${g.photos.length} photo(s) reviennent au groupe de départ de leur lot.`)) return;
    run(() => atelier.deleteGroup(g.id));
  };

  if (error && !list) return <main className="page"><p className="error">{error}</p></main>;

  return (
    <>
      <Steps current="group" version={version} />
      <div className="at-split">
        <section className="at-left" aria-label="Photos vérifiées">
          <div className="at-row">
            <div className="seg at-seg" role="radiogroup" aria-label="Photos affichées">
              <label className={ungroupedOnly ? "on" : ""}>
                <input type="radio" name="filter" checked={ungroupedOnly} onChange={() => setUngroupedOnly(true)} />
                Groupe de départ
              </label>
              <label className={!ungroupedOnly ? "on" : ""}>
                <input type="radio" name="filter" checked={!ungroupedOnly} onChange={() => setUngroupedOnly(false)} />
                Toutes les vérifiées
              </label>
            </div>
            <select className="at-input" aria-label="Lot" value={lot} onChange={(e) => setLot(e.target.value)}>
              <option value="">Tous les lots</option>
              {lots.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </select>
            <div className="at-grow" />
            {chosen.length > 0 && (
              <span className="at-row">
                <strong>{chosen.length > 1 ? `${fmt(chosen.length)} sélectionnées` : "1 sélectionnée"}</strong>
                <button className="btn small" onClick={() => setSelected(new Set())}>Désélectionner</button>
              </span>
            )}
          </div>
          {error && <p className="error">{error}</p>}
          {planError && <p className="error">plan.json illisible, à corriger à la main : {planError}</p>}
          {pending.map((l) => (
            <div key={l.id} className="at-inbox">
              <div className="at-grow">
                <span className="at-name">{l.name}</span>
                <span className="at-meta">
                  {l.todo > 1 ? `${fmt(l.todo)} photos pas encore validées` : "1 photo pas encore validée"} à l'étape Retoucher : elles ne sont pas montrées ici.
                </span>
              </div>
              <a className="btn" href={href({ name: "atelier-edit", id: l.id })}>Retoucher</a>
              <button className="btn primary" disabled={busy} onClick={() => checkLot(l)}>
                Valider tout le lot
              </button>
            </div>
          ))}
          <p className="at-meta">Clic : sélectionner ou désélectionner · Maj+clic : une plage · Ctrl+A : tout · Échap : rien.</p>
          {list && visible.length === 0 && (
            <div className="at-empty">
              {ungroupedOnly ? "Toutes les photos vérifiées ont quitté le groupe de départ de leur lot." : "Aucune photo vérifiée."}{" "}
              <a href={href({ name: "atelier" })}>Lots</a>
            </div>
          )}
          {sections.map(([name, ps]) => (
            <div key={name} className="at-section">
              <div className="at-section-head">
                <h2>{name}</h2>
                <span>{nPhotos(ps.length)}</span>
                <button className="btn small" onClick={() => setSelected(new Set([...selected, ...ps.map((p) => p.id)]))}>
                  Tout sélectionner
                </button>
                <a className="btn small" href={href({ name: "atelier-lot", id: ps[0].lot })} title="Sens, ordre, groupes, mise de côté">Trier</a>
                <a className="btn small" href={href({ name: "atelier-edit", id: ps[0].lot })} title="Cadre, couleurs, tags">Retoucher</a>
              </div>
              <div className="at-picks">
                {dates.entries(ps).map((e) => {
                  if (e.kind === "head") {
                    const all = e.ids.every((x) => selected.has(x));
                    return (
                      <DateHead
                        key={e.key}
                        head={e}
                        onToggle={dates.toggle}
                        extra={
                          <button className="btn small" onClick={() => setSelected(all ? new Set([...selected].filter((x) => !e.ids.includes(x))) : new Set([...selected, ...e.ids]))}>
                            {all ? "Désélectionner" : "Sélectionner"}
                          </button>
                        }
                      />
                    );
                  }
                  const p = e.item;
                  return (
                  <button
                    key={p.id}
                    className={`at-pick${selected.has(p.id) ? " on" : ""}`}
                    aria-pressed={selected.has(p.id)}
                    aria-label={`${p.name}${p.group ? `, dans ${p.group.name}` : ""}`}
                    onClick={(e) => pick(p, e)}
                  >
                    <Thumb photo={p} />
                    {selected.has(p.id) && <span className="badge ok" aria-hidden="true">✓</span>}
                    {p.group && !p.group.start && <span className="at-pick-group">{p.group.name}</span>}
                  </button>
                  );
                })}
              </div>
            </div>
          ))}
        </section>

        <aside className="at-right" aria-label="Groupes">
          {asksKeep && (
            <label className="at-check" title="Sinon, elles prennent la date, le lieu et les tags du nouveau groupe">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              Garder la date, le lieu et les tags de l'ancien groupe
            </label>
          )}
          <NewGroup busy={busy} count={chosen.length} known={known} suggested={commonDate((list ?? []).filter((p) => selected.has(p.id)).map((p) => p.taken))} onCreate={(body) => run(async () => {
            await atelier.createGroup({ ...body, photos: chosen, keep });
            setSelected(new Set());
          })} />
          <div className="at-section-head">
            <h2>{others.length ? `${others.length} groupe(s)` : "Aucun groupe"}</h2>
            <span>en plus des groupes de départ</span>
          </div>
          {others.map((g) => (
            <div key={g.id} className="at-group">
              <div className="at-group-head">
                <div className="at-grow">
                  <span className="at-name">{g.name}</span>
                  <span className="at-meta">
                    {nPhotos(g.photos.length)}
                    {g.lots > 1 && ` · ${g.lots} lots`}
                    {g.date ? ` · ${formatGroupDate(g.date)}${g.date_origin === "group" ? "" : " (1re photo)"}` : " · sans date"}
                    {g.place && ` · ${g.place}`}
                    {g.geo && <span className="at-gps" title={g.geo.label ?? ""}> GPS</span>}
                  </span>
                </div>
                <button className="icon-btn small" aria-label={`Supprimer le groupe ${g.name}`} title="Supprimer le groupe" disabled={busy} onClick={() => remove(g)}>
                  ×
                </button>
              </div>
              {g.tags.length > 0 && (
                <div className="at-tags">
                  {g.tags.map((t) => <span key={t.name} className="tag small">{t.name}</span>)}
                </div>
              )}
              {g.blocked.map((b) => <span key={b} className="at-warn">Pas exportable : {b}.</span>)}
              {g.exists && <span className="at-warn">Dossier déjà dans la bibliothèque : la numérotation y continuera.</span>}
              {g.unchecked > 0 && <span className="at-warn">{g.unchecked} photo(s) à valider à l'étape Retoucher.</span>}
              {g.missing.length > 0 && <span className="error">{g.missing.length} photo(s) absente(s) de l'atelier.</span>}
              <div className="at-group-actions">
                <button className="btn small primary" disabled={busy || chosen.length === 0} onClick={() => assign(g)}>
                  Ajouter{chosen.length ? ` ${chosen.length > 1 ? `les ${chosen.length} photos` : "la photo"}` : ""}
                </button>
                {editing !== g.id && (
                  <button className="btn small" disabled={busy} onClick={() => setEditing(g.id)}>
                    {g.place || g.tags.length ? "Lieu et tags" : "+ Lieu, tags"}
                  </button>
                )}
                <a className="btn small" href={href({ name: "atelier-review", id: g.id })}>Revoir</a>
                <a className="btn small" href={href({ name: "atelier-export", group: g.id })}>Exporter</a>
              </div>
              {editing === g.id && (
                <GroupEdit
                  group={g}
                  known={known}
                  busy={busy}
                  onCancel={() => setEditing(null)}
                  onSave={async (body) => {
                    if (await run(() => atelier.editGroup(g.id, body))) setEditing(null);
                  }}
                />
              )}
            </div>
          ))}
          {starts.length > 0 && (
            <div className="at-section-head">
              <h2>Groupes de départ</h2>
              <span>un par lot, à découper ou à nommer tel quel</span>
            </div>
          )}
          {starts.map((g) => (
            <div key={g.id} className="at-group">
              <div className="at-group-head">
                <div className="at-grow">
                  <span className="at-name">{g.name}</span>
                  <span className="at-meta">
                    {nPhotos(g.photos.length)}
                    {g.unchecked > 0 && ` · ${fmt(g.unchecked)} à valider`}
                    {g.date && ` · ${formatGroupDate(g.date)}${g.date_origin === "group" ? "" : " (1re photo)"}`}
                  </span>
                </div>
                <a className="btn small" href={href({ name: "atelier-review", id: g.id })}>Nommer</a>
              </div>
            </div>
          ))}
        </aside>
      </div>
    </>
  );
}

/** Vignette avec la rotation et le noir et blanc de la photo. */
export function Thumb({ photo }: { photo: AtelierPhoto }) {
  return (
    <img
      src={atelier.thumb(photo.id, photo.v)}
      alt=""
      loading="lazy"
      draggable={false}
      style={{ filter: photo.bw ? "grayscale(1)" : undefined, transform: photoTransform(photo) }}
    />
  );
}

/** Champs année / mois / jour (`xx` si vides), avec la date au format du groupe ou null. */
export function DateFields(p: {
  value: [string, string, string];
  onChange: (v: [string, string, string]) => void;
  onEnter?: () => void;
}) {
  const [y, m, d] = p.value;
  const field = (label: string, v: string, i: number, w: string, max: number) => (
    <label className="at-field" style={{ width: w }}>
      {label}
      <input
        className="at-input"
        inputMode="numeric"
        value={v}
        maxLength={max}
        placeholder={i === 0 ? "AAAA" : "xx"}
        onChange={(e) => {
          const next = [...p.value] as [string, string, string];
          next[i] = e.target.value.replace(/\D/g, "");
          p.onChange(next);
        }}
        onKeyDown={(e) => e.key === "Enter" && p.onEnter?.()}
      />
    </label>
  );
  return (
    <>
      {field("Année", y, 0, "84px", 4)}
      {field("Mois", m, 1, "60px", 2)}
      {field("Jour", d, 2, "60px", 2)}
    </>
  );
}

function NewGroup(p: {
  busy: boolean;
  count: number;
  suggested?: [string, string, string] | null; // date commune aux prises de vue (EXIF) des photos choisies
  known: KnownTag[];
  onCreate: (body: { date: string | null; label: string | null; place: string | null; geo: Geo | null; tags: TagRef[] }) => Promise<boolean>;
}) {
  const [date, setDate] = useState<[string, string, string]>(["", "", ""]);
  const [label, setLabel] = useState("");
  const [place, setPlace] = useState<PlaceValue>({ place: "", geo: null });
  const [tags, setTags] = useState<TagRef[]>([]);
  const iso = groupDate(...date);
  const name = label.trim().replace(/\s+/g, " ");
  const undated = date.every((x) => !x);
  const valid = (!!iso || undated) && !/[/\\]/.test(name) && (p.count > 0 || !!name);

  const submit = async () => {
    if (!valid || p.busy) return;
    const pl = place.place.trim() || null;
    if (await p.onCreate({ date: iso, label: name || null, place: pl, geo: pl ? place.geo : null, tags })) {
      setLabel("");
      setPlace({ place: "", geo: null });
      setTags([]);
      setDate([date[0], "", ""]); // l'année sert souvent au groupe suivant
    }
  };

  return (
    <form
      className="at-newgroup"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <span className="at-label">Nouveau groupe</span>
      {p.suggested && groupDate(...p.suggested) !== iso && (
        <button type="button" className="btn small" onClick={() => setDate(p.suggested!)} title="Date de prise de vue lue dans l'EXIF des photos choisies">
          Date d'après les photos : {groupDate(...p.suggested)}
        </button>
      )}
      <div className="at-row">
        <DateFields value={date} onChange={setDate} />
        <label className="at-field at-grow">
          Nom
          <input className="at-input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
        </label>
      </div>
      <div className="at-field">
        Lieu (facultatif, pour toutes les photos du groupe)
        <PlaceInput value={place} onChange={setPlace} disabled={p.busy} />
      </div>
      <div className="at-field">
        Tags (facultatif, pour toutes les photos du groupe)
        <TagZone id="new" value={tags} onChange={setTags} known={p.known} disabled={p.busy} />
      </div>
      <span className="at-meta">
        {iso && name && valid
          ? <code>{`${iso.slice(0, 4)}/${iso} - ${name}/`}</code>
          : !iso && !undated
            ? "Année sur 4 chiffres ; mois et jour inconnus : laisser vide (xx)."
            : "Nom et date facultatifs jusqu'à l'export ; sans date, celle de la première photo."}
        {/[/\\]/.test(name) && <span className="error"> Pas de « / » ni de « \ » dans le nom.</span>}
      </span>
      <button className="btn primary" type="submit" disabled={!valid || p.busy}>
        {p.count ? `Créer avec ${p.count > 1 ? `les ${p.count} photos` : "la photo"}` : "Créer le groupe"}
      </button>
    </form>
  );
}

/** Lieu et tags d'un groupe existant : appliqués à toutes ses photos à l'export. */
function GroupEdit(p: {
  group: Group;
  known: KnownTag[];
  busy: boolean;
  onSave: (body: { place: string | null; geo: Geo | null; tags: TagRef[] }) => void;
  onCancel: () => void;
}) {
  const [place, setPlace] = useState<PlaceValue>({ place: p.group.place ?? "", geo: p.group.geo });
  const [tags, setTags] = useState<TagRef[]>(p.group.tags);
  return (
    <form
      className="at-own-form"
      onSubmit={(e) => {
        e.preventDefault();
        const pl = place.place.trim() || null;
        p.onSave({ place: pl, geo: pl ? place.geo : null, tags });
      }}
    >
      <div className="at-field">
        Lieu, pour toutes les photos du groupe
        <PlaceInput value={place} onChange={setPlace} disabled={p.busy} autoFocus />
      </div>
      <div className="at-field">
        Tags, pour toutes les photos du groupe
        <TagZone id={`edit-${p.group.id}`} value={tags} onChange={setTags} known={p.known} disabled={p.busy} />
      </div>
      <div className="at-row">
        <button className="btn small primary" type="submit" disabled={p.busy}>Enregistrer</button>
        <button className="btn small" type="button" onClick={p.onCancel}>Annuler</button>
      </div>
    </form>
  );
}
