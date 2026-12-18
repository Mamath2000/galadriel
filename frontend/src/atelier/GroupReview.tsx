import { useCallback, useEffect, useState } from "react";
import type { TagRef } from "../library/api";
import { useKnownTags } from "../library/tags";
import { href } from "../router";
import { atelier, dateFields, formatGroupDate, groupDate, sharedMeta, STATE_LABEL, type AtelierPhoto, type Geo, type Group } from "./api";
import "./atelier.css";
import { DateFields, Thumb } from "./Regroup";
import { Steps } from "./Steps";
import { PlaceInput, type PlaceValue } from "./PlaceInput";
import { TagZone } from "./TagZone";

/** Numéro du fichier de la photo `i` : la numérotation part de `first` (elle continue dans un dossier existant). */
const num = (i: number, n: number, first = 1) => String(first + i).padStart(Math.max(3, String(first + n - 1).length), "0");

/** Atelier, étape 4 : revoir un groupe — date, label, lieu et tags du groupe (appliqués à toutes ses photos) ; ordre
 * des photos (glisser-déposer, Alt+← →) ; exceptions d'une photo (date, lieu, tags en plus). */
export function GroupReview({ id }: { id: string }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [list, setList] = useState<AtelierPhoto[]>([]);
  const [all, setAll] = useState<Group[]>([]); // pour Précédent / Suivant
  const [cur, setCur] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const known = useKnownTags(true);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const reload = useCallback(async () => {
    try {
      const [g, pl] = await Promise.all([atelier.group(id), atelier.plan()]);
      setGroup(g.group);
      setList(g.photos);
      setAll(pl.groups);
      setCur((c) => (c && g.photos.some((p) => p.id === c) ? c : g.photos[0]?.id ?? null));
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => {
    reload();
  }, [reload]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      await reload();
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Nouvel ordre affiché tout de suite, puis enregistré ; en cas de refus, l'ordre du serveur revient.
  const order = useCallback(
    (next: AtelierPhoto[]) => {
      setList(next);
      run(async () => setGroup(await atelier.reorder(id, next.map((p) => p.id))));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  const move = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || to >= list.length) return;
    const next = list.slice();
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    order(next);
  };

  const idx = list.findIndex((p) => p.id === cur);
  const photo = idx >= 0 ? list[idx] : null;

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, .dialog") || idx < 0) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const to = e.key === "ArrowLeft" ? idx - 1 : idx + 1;
      if (e.altKey) move(idx, to);
      else if (list[to]) setCur(list[to].id);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });

  const editPhoto = (patch: Partial<AtelierPhoto>) =>
    photo && run(async () => {
      const p = await atelier.patch(photo.id, patch);
      setList((l) => l.map((x) => (x.id === p.id ? p : x)));
    });

  if (error && !group) return <main className="page"><p className="error">{error}</p></main>;
  if (!group) return null;

  const pos = all.findIndex((g) => g.id === id);
  const prev = all[pos - 1];
  const next = all[pos + 1];
  const n = list.length;

  return (
    <>
      <Steps current="group" version={version} />
      <div className="at-split">
        <main className="at-left" aria-label="Photos du groupe">
          <div className="at-row">
            <a className="btn small" href={href({ name: "atelier-group" })}>← Groupes</a>
            <span className="at-meta">Groupe {pos + 1} sur {all.length}</span>
            <div className="at-grow" />
            {prev && <a className="btn small" href={href({ name: "atelier-review", id: prev.id })}>← Précédent</a>}
            {next && <a className="btn small" href={href({ name: "atelier-review", id: next.id })}>Suivant →</a>}
            <a className="btn small primary" href={href({ name: "atelier-export", group: id })}>Exporter ce groupe</a>
          </div>

          <GroupForm key={`${group.id}-${group.date_origin === "group" ? group.date : ""}-${group.label}-${group.place}-${group.geo?.lat}`} group={group} busy={busy} onSave={(body) => run(async () => {
            setGroup(await atelier.editGroup(id, body));
            await reload();
          })} />

          <div className="at-meta at-paths">
            {group.path ? <span>Dossier <code>{group.path}/</code></span> : <span>Pas encore de dossier : {group.blocked.join(" ; ")}.</span>}
            {group.path && n > 0 && (
              <span>
                Fichiers <code>{group.name} - {num(0, n, group.first)}.jpg</code>{n > 1 && <> à <code>- {num(n - 1, n, group.first)}.jpg</code></>}
              </span>
            )}
            {group.lots > 1 && <span>Photos de {group.lots} lots</span>}
          </div>
          {group.path && group.blocked.map((b) => <p key={b} className="at-warn">Pas exportable : {b}.</p>)}
          {group.exists && <p className="at-warn">Ce dossier existe déjà dans la bibliothèque : la numérotation y continue à partir de {num(0, n, group.first)}.</p>}
          {group.missing.length > 0 && <p className="error">Absentes de l'atelier (fichiers retirés à la main) : {group.missing.join(", ")}.</p>}

          <div className="at-block at-grouptags">
            <span className="at-label">Tags du groupe — appliqués à toutes ses photos</span>
            <TagZone
              id="group"
              value={group.tags}
              known={known}
              disabled={busy}
              onChange={(tags: TagRef[]) => run(async () => {
                setGroup({ ...group, tags });
                setGroup(await atelier.editGroup(id, { tags }));
                await reload();
              })}
            />
          </div>
          {error && <p className="error">{error}</p>}

          <div className="at-row">
            <span className="at-meta">Glissez une photo pour changer sa place (ou Alt+← →). L'ordre donne les numéros des fichiers.</span>
            <div className="at-grow" />
            <button className="btn small" disabled={busy || n < 2} onClick={() => order(list.slice().sort((a, b) => a.lot_name.localeCompare(b.lot_name) || a.name.localeCompare(b.name)))}>
              Trier par nom d'origine
            </button>
            <button className="btn small" disabled={busy || n < 2} onClick={() => order(list.slice().reverse())}>Inverser</button>
          </div>

          {n === 0 ? (
            <div className="at-empty">
              Aucune photo : ajoutez-en depuis <a href={href({ name: "atelier-group" })}>Regrouper</a>.
            </div>
          ) : (
            <div className="at-order" role="listbox" aria-label="Ordre des photos du groupe">
              {list.map((p, i) => (
                // div et non button : Firefox ne fait pas glisser un bouton.
                <div
                  key={p.id}
                  role="option"
                  tabIndex={p.id === cur || (!cur && i === 0) ? 0 : -1}
                  aria-selected={p.id === cur}
                  aria-label={`Position ${i + 1}, ${p.name}`}
                  className={`at-pick${p.id === cur ? " on" : ""}${over === i && drag !== null && drag !== i ? " drop" : ""}${drag === i ? " dragging" : ""}`}
                  draggable
                  onClick={() => setCur(p.id)}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(i));
                    setDrag(i);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (over !== i) setOver(i);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (drag !== null) move(drag, i);
                    setDrag(null);
                    setOver(null);
                  }}
                  onDragEnd={() => {
                    setDrag(null);
                    setOver(null);
                  }}
                >
                  <Thumb photo={p} />
                  <span className="at-num">{num(i, n, group.first)}</span>
                  {(p.date || p.place) && (
                    <span className="at-own" title="Valeurs propres à la photo, différentes de celles du groupe">
                      {p.date && p.place ? "date et lieu propres" : p.date ? "date propre" : "lieu propre"}
                    </span>
                  )}
                  {!p.date && !p.place && p.inherited && (
                    <span className="at-own" title="Date, lieu ou tags gardés du groupe que la photo a quitté">ancien groupe</span>
                  )}
                  {p.state !== "checked" && <span className="at-own warn">{STATE_LABEL[p.state].toLowerCase()}</span>}
                </div>
              ))}
            </div>
          )}
        </main>

        <aside className="at-right" aria-label="Photo choisie">
          {photo ? (
            <>
              <div className="at-rv-preview">
                <Thumb photo={photo} />
              </div>
              <div className="at-block">
                <span className="at-name">Position {idx + 1} · fichier {num(idx, n, group.first)} · {photo.files.join(" + ")}</span>
                <span className="at-meta">Lot {photo.lot_name} · {STATE_LABEL[photo.state].toLowerCase()}</span>
                {photo.state !== "checked" && <span className="at-warn">Repassée à vérifier : elle ne sera pas exportée tant qu'elle n'est pas vérifiée.</span>}
              </div>
              <div className="at-block">
                <span className="at-label">Cette photo seulement</span>
                <span className="at-meta">Le groupe donne la date, le lieu et les tags de toutes ses photos ; ici, ce qui ne vaut que pour celle-ci.</span>
              </div>
              <PhotoDate key={`${photo.id}-${photo.date}-${photo.place}-${group.date}-${group.place}`} photo={photo} busy={busy} onSave={editPhoto} />
              <div className="at-block">
                <span className="at-label">Tags en plus</span>
                <TagZone id="photo" value={photo.tags} inherited={sharedMeta(photo).tags} known={known} disabled={busy} onChange={(tags) => editPhoto({ tags })} />
              </div>
              <div className="at-grow" />
              <div className="at-row">
                <a className="btn at-grow-btn" href={href({ name: "atelier-edit", id: photo.lot, group: id, n: list.indexOf(photo) })}>Retoucher</a>
                {!group.start && (
                  <button className="btn at-grow-btn" disabled={busy} title="Elle revient au groupe de départ de son lot" onClick={() => run(async () => {
                    setGroup(await atelier.removeFromGroup(id, [photo.id]));
                    await reload();
                  })}>
                    Retirer du groupe
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="at-meta">Choisissez une photo.</div>
          )}
        </aside>
      </div>

    </>
  );
}

function GroupForm(p: { group: Group; busy: boolean; onSave: (body: { date?: string | null; label?: string | null; place?: string | null; geo?: Geo | null }) => Promise<boolean> }) {
  const typed = p.group.date_origin === "group" ? p.group.date : null; // héritée : montrée à part, jamais figée
  const [date, setDate] = useState(dateFields(typed));
  const [label, setLabel] = useState(p.group.label ?? "");
  const [place, setPlace] = useState<PlaceValue>({ place: p.group.place ?? "", geo: p.group.geo });
  const iso = groupDate(...date);
  const name = label.trim().replace(/\s+/g, " ");
  const pl = place.place.trim() || null;
  const undated = date.every((x) => !x);
  const changed = iso !== typed || name !== (p.group.label ?? "") || pl !== p.group.place || (place.geo?.lat ?? null) !== (p.group.geo?.lat ?? null);
  const valid = (!!iso || undated) && !/[/\\]/.test(name);
  const save = () => {
    if (changed && valid && !p.busy) p.onSave({ date: iso, label: name || null, place: pl, geo: pl ? place.geo : null });
  };
  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && save();
  return (
    <div className="at-groupform">
      <DateFields value={date} onChange={setDate} onEnter={save} />
      <label className="at-field at-grow">
        Nom
        <input className="at-input strong" value={label} maxLength={80} placeholder={p.group.label ? "" : `${p.group.name} (provisoire)`} onChange={(e) => setLabel(e.target.value)} onKeyDown={enter} />
      </label>
      <div className="at-field at-grow">
        Lieu, pour toutes les photos
        <PlaceInput value={place} onChange={setPlace} onEnter={save} disabled={p.busy} />
      </div>
      <button className="btn primary" disabled={!changed || !valid || p.busy} onClick={save}>Enregistrer</button>
      {!valid && <span className="error">Année sur 4 chiffres (ou rien), nom sans « / ».</span>}
      {valid && undated && (
        <span className="at-meta">
          {p.group.date && !typed
            ? `Date héritée de la première photo${p.group.date_origin === "exif" ? " (EXIF)" : ""} : ${formatGroupDate(p.group.date)}.`
            : "Pas de date : l'année est nécessaire pour exporter."}
        </span>
      )}
    </div>
  );
}

/** Date et lieu d'une photo : ceux du groupe, ou les siens. */
function PhotoDate(p: { photo: AtelierPhoto; busy: boolean; onSave: (patch: Partial<AtelierPhoto>) => unknown }) {
  const shared = sharedMeta(p.photo);
  const own = !!(p.photo.date || p.photo.place);
  const [open, setOpen] = useState(own);
  const [date, setDate] = useState(dateFields(p.photo.date ?? shared.date));
  const [place, setPlace] = useState<PlaceValue>(
    p.photo.place ? { place: p.photo.place, geo: p.photo.geo } : { place: shared.place ?? "", geo: shared.geo },
  );
  const iso = groupDate(...date);
  const valid = !!iso || date.every((x) => !x);
  return (
    <div className="at-block">
      <span className="at-label">Date et lieu propres</span>
      {!open ? (
        <>
          <span>
            {shared.date ? formatGroupDate(shared.date) : "sans date"}
            {shared.place && ` · ${shared.place}`} <span className="at-meta">({p.photo.inherited ? "gardés de son ancien groupe" : "ceux du groupe"})</span>
          </span>
          <button className="btn small" onClick={() => setOpen(true)}>Une autre date ou un autre lieu pour cette photo</button>
        </>
      ) : (
        <div className="at-own-form">
          <div className="at-row">
            <DateFields value={date} onChange={setDate} />
            <div className="at-field at-grow">
              Lieu
              <PlaceInput value={place} onChange={setPlace} disabled={p.busy} />
            </div>
          </div>
          {!valid && <span className="error">Année sur 4 chiffres, ou rien.</span>}
          <div className="at-row">
            <button className="btn small primary" disabled={!valid || p.busy} onClick={() => {
                const pl = place.place.trim() || null;
                p.onSave({ date: iso, place: pl, geo: pl ? place.geo : null });
              }}>
              Enregistrer
            </button>
            <button
              className="btn small"
              disabled={p.busy}
              onClick={() => {
                if (own) p.onSave({ date: null, place: null, geo: null });
                else setOpen(false);
              }}
            >
              Reprendre ceux du groupe
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
