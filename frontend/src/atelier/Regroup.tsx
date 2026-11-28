import { useCallback, useEffect, useMemo, useState } from "react";
import { fmt, photos as nPhotos } from "../library/api";
import { href } from "../router";
import { atelier, formatGroupDate, groupDate, type AtelierPhoto, type Group, type LotSummary } from "./api";
import "./atelier.css";
import { Steps } from "./Steps";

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

  const reload = useCallback(async () => {
    try {
      const [ph, pl, ls] = await Promise.all([atelier.photos("checked"), atelier.plan(), atelier.lots()]);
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
    () => (list ?? []).filter((p) => (!lot || p.lot_name === lot) && (!ungroupedOnly || !p.group)),
    [list, lot, ungroupedOnly],
  );
  const sections = useMemo(() => {
    const out = new Map<string, AtelierPhoto[]>();
    for (const p of visible) out.set(p.lot_name, [...(out.get(p.lot_name) ?? []), p]);
    return [...out];
  }, [visible]);
  // La sélection suit l'ordre d'affichage (lot puis nom) : c'est l'ordre d'ajout au groupe.
  const chosen = visible.filter((p) => selected.has(p.id)).map((p) => p.id);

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

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const assign = (g: Group) =>
    run(async () => {
      await atelier.addToGroup(g.id, chosen);
      setSelected(new Set());
    });

  const remove = (g: Group) => {
    if (g.photos.length && !confirm(`Supprimer le groupe « ${g.name} » ? Ses ${g.photos.length} photo(s) repassent sans groupe.`)) return;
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
                Sans groupe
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
                  {l.todo > 1 ? `${fmt(l.todo)} photos pas encore validées` : "1 photo pas encore validée"} à l'étape Retoucher : elles ne se regroupent pas.
                </span>
              </div>
              <a className="btn" href={href({ name: "atelier-edit", id: l.id, n: l.next ?? 0 })}>Retoucher</a>
              <button className="btn primary" disabled={busy} onClick={() => run(() => atelier.checkLot(l.id))}>
                Valider tout le lot
              </button>
            </div>
          ))}
          <p className="at-meta">Clic : sélectionner ou désélectionner · Maj+clic : une plage · Ctrl+A : tout · Échap : rien.</p>
          {list && visible.length === 0 && (
            <div className="at-empty">
              {ungroupedOnly ? "Toutes les photos vérifiées sont dans un groupe." : "Aucune photo vérifiée."}{" "}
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
              </div>
              <div className="at-picks">
                {ps.map((p) => (
                  <button
                    key={p.id}
                    className={`at-pick${selected.has(p.id) ? " on" : ""}`}
                    aria-pressed={selected.has(p.id)}
                    aria-label={`${p.name}${p.group ? `, dans ${p.group.name}` : ""}`}
                    onClick={(e) => pick(p, e)}
                  >
                    <Thumb photo={p} />
                    {selected.has(p.id) && <span className="badge ok" aria-hidden="true">✓</span>}
                    {p.group && <span className="at-pick-group">{p.group.name}</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </section>

        <aside className="at-right" aria-label="Groupes">
          <NewGroup busy={busy} count={chosen.length} onCreate={(body) => run(async () => {
            const g = await atelier.createGroup(body);
            if (chosen.length) await atelier.addToGroup(g.id, chosen);
            setSelected(new Set());
          })} />
          <div className="at-section-head">
            <h2>{groups.length ? `${groups.length} groupe(s)` : "Aucun groupe"}</h2>
            <span>communs à tous les lots</span>
          </div>
          {groups.map((g) => (
            <div key={g.id} className="at-group">
              <div className="at-grow">
                <span className="at-meta">{g.date.slice(0, 4)}/</span>
                <span className="at-name">{g.name}</span>
                <span className="at-meta">
                  {nPhotos(g.photos.length)}
                  {g.lots > 1 && ` · ${g.lots} lots`}
                  {g.place && ` · ${g.place}`}
                  {` · ${formatGroupDate(g.date)}`}
                </span>
                {g.exists && <span className="at-warn">Dossier déjà dans la bibliothèque : la numérotation y continuera.</span>}
                {g.unchecked > 0 && <span className="at-warn">{g.unchecked} photo(s) repassée(s) à vérifier.</span>}
                {g.missing.length > 0 && <span className="error">{g.missing.length} photo(s) absente(s) de l'atelier.</span>}
              </div>
              <div className="at-group-actions">
                <button className="btn small primary" disabled={busy || chosen.length === 0} onClick={() => assign(g)}>
                  Ajouter{chosen.length ? ` (${chosen.length})` : ""}
                </button>
                <a className="btn small" href={href({ name: "atelier-review", id: g.id })}>Revoir</a>
                <a className="btn small" href={href({ name: "atelier-export", group: g.id })}>Exporter</a>
                <button className="icon-btn small" aria-label={`Supprimer le groupe ${g.name}`} disabled={busy} onClick={() => remove(g)}>
                  ×
                </button>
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
      src={atelier.thumb(photo.id)}
      alt=""
      loading="lazy"
      draggable={false}
      style={{ filter: photo.bw ? "grayscale(1)" : undefined, transform: photo.rotate ? `rotate(${photo.rotate}deg)` : undefined }}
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

function NewGroup(p: { busy: boolean; count: number; onCreate: (body: { date: string; label: string; place: string | null }) => Promise<boolean> }) {
  const [date, setDate] = useState<[string, string, string]>(["", "", ""]);
  const [label, setLabel] = useState("");
  const [place, setPlace] = useState("");
  const iso = groupDate(...date);
  const name = label.trim().replace(/\s+/g, " ");
  const valid = !!iso && !!name && !/[/\\]/.test(name);

  const submit = async () => {
    if (!valid || p.busy) return;
    if (await p.onCreate({ date: iso!, label: name, place: place.trim() || null })) {
      setLabel("");
      setPlace("");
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
      <div className="at-row">
        <DateFields value={date} onChange={setDate} />
        <label className="at-field at-grow">
          Label
          <input className="at-input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
        </label>
      </div>
      <label className="at-field">
        Lieu (facultatif)
        <input className="at-input" value={place} maxLength={200} onChange={(e) => setPlace(e.target.value)} />
      </label>
      <span className="at-meta">
        {valid ? <code>{`${iso!.slice(0, 4)}/${iso} - ${name}/`}</code> : "Année obligatoire ; mois et jour inconnus : laisser vide (xx)."}
        {/[/\\]/.test(name) && <span className="error"> Pas de « / » ni de « \ » dans le label.</span>}
      </span>
      <button className="btn primary" type="submit" disabled={!valid || p.busy}>
        {p.count ? `Créer avec ${p.count > 1 ? `les ${p.count} photos` : "la photo"}` : "Créer le groupe"}
      </button>
    </form>
  );
}
