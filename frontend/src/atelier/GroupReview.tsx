import { useCallback, useEffect, useState } from "react";
import { CATEGORIES, type TagRef } from "../library/api";
import { TagPicker } from "../library/TagPicker";
import { href } from "../router";
import { atelier, dateFields, formatGroupDate, groupDate, STATE_LABEL, type AtelierPhoto, type Group } from "./api";
import "./atelier.css";
import { DateFields, Thumb } from "./Regroup";
import { Steps } from "./Steps";

/** Numéro du fichier de la photo `i` : la numérotation part de `first` (elle continue dans un dossier existant). */
const num = (i: number, n: number, first = 1) => String(first + i).padStart(Math.max(3, String(first + n - 1).length), "0");

/** Atelier, écran 4 : revoir un groupe — date, label, lieu ; ordre des photos (glisser-déposer, Alt+← →) ;
 * date et lieu propres à une photo ; tags. */
export function GroupReview({ id }: { id: string }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [list, setList] = useState<AtelierPhoto[]>([]);
  const [all, setAll] = useState<Group[]>([]); // pour Précédent / Suivant
  const [cur, setCur] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tagging, setTagging] = useState<"photo" | "group" | null>(null);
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

          <GroupForm key={`${group.id}-${group.date}-${group.label}-${group.place}`} group={group} busy={busy} onSave={(body) => run(async () => {
            setGroup(await atelier.editGroup(id, body));
            await reload();
          })} />

          <div className="at-meta at-paths">
            <span>Dossier <code>{group.path}/</code></span>
            {n > 0 && (
              <span>
                Fichiers <code>{group.name} - {num(0, n, group.first)}.jpg</code>{n > 1 && <> à <code>- {num(n - 1, n, group.first)}.jpg</code></>}
              </span>
            )}
            {group.lots > 1 && <span>Photos de {group.lots} lots</span>}
          </div>
          {group.exists && <p className="at-warn">Ce dossier existe déjà dans la bibliothèque : la numérotation y continue à partir de {num(0, n, group.first)}.</p>}
          {group.missing.length > 0 && <p className="error">Absentes de l'atelier (fichiers retirés à la main) : {group.missing.join(", ")}.</p>}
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
                  {(p.date || p.place) && <span className="at-own">date propre</span>}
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
              <PhotoDate key={`${photo.id}-${photo.date}-${photo.place}`} photo={photo} group={group} busy={busy} onSave={editPhoto} />
              <div className="at-block">
                <span className="at-label">Tags</span>
                <div className="at-tags">
                  {photo.tags.map((t) => (
                    <span key={t.name} className="tag" title={CATEGORIES.find((c) => c.value === t.category)?.label}>
                      {t.name}
                      <button aria-label={`Retirer le tag ${t.name}`} disabled={busy} onClick={() => editPhoto({ tags: photo.tags.filter((x) => x !== t) })}>×</button>
                    </span>
                  ))}
                  <button className="tag add" disabled={busy} onClick={() => setTagging("photo")}>+ tag</button>
                </div>
                <button className="btn small" disabled={busy || n === 0} onClick={() => setTagging("group")}>Ajouter un tag à tout le groupe</button>
              </div>
              <div className="at-grow" />
              <div className="at-row">
                <a className="btn at-grow-btn" href={href({ name: "atelier-edit", id: photo.lot, n: photo.rank })}>Retoucher</a>
                <button className="btn at-grow-btn" disabled={busy} onClick={() => run(async () => {
                  setGroup(await atelier.removeFromGroup(id, [photo.id]));
                  await reload();
                })}>
                  Retirer du groupe
                </button>
              </div>
            </>
          ) : (
            <div className="at-meta">Choisissez une photo.</div>
          )}
        </aside>
      </div>

      {tagging && (
        <TagPicker
          target={tagging === "group" ? `Toutes les photos du groupe « ${group.name} »` : `La photo ${photo?.name}`}
          note="Le tag est écrit dans le JSON de chaque photo, puis dans le fichier exporté."
          withAtelier
          busy={busy}
          onClose={() => setTagging(null)}
          onSubmit={async (tag: TagRef) => {
            const ok = await run(async () => {
              if (tagging === "group") {
                const r = await atelier.tagGroup(id, tag);
                if (r.failed.length) setError(`${r.failed.length} photo(s) non taguée(s) : ${r.failed[0].error}`);
                await reload();
              } else if (photo && !photo.tags.some((t) => t.name.toLowerCase() === tag.name.toLowerCase())) {
                const p = await atelier.patch(photo.id, { tags: [...photo.tags, tag] });
                setList((l) => l.map((x) => (x.id === p.id ? p : x)));
              }
            });
            if (ok) setTagging(null);
          }}
        />
      )}
    </>
  );
}

function GroupForm(p: { group: Group; busy: boolean; onSave: (body: { date?: string; label?: string; place?: string | null }) => Promise<boolean> }) {
  const [date, setDate] = useState(dateFields(p.group.date));
  const [label, setLabel] = useState(p.group.label);
  const [place, setPlace] = useState(p.group.place ?? "");
  const iso = groupDate(...date);
  const name = label.trim().replace(/\s+/g, " ");
  const changed = iso !== p.group.date || name !== p.group.label || (place.trim() || null) !== p.group.place;
  const valid = !!iso && !!name && !/[/\\]/.test(name);
  const save = () => {
    if (changed && valid && !p.busy) p.onSave({ date: iso!, label: name, place: place.trim() || null });
  };
  const enter = (e: React.KeyboardEvent) => e.key === "Enter" && save();
  return (
    <div className="at-groupform">
      <DateFields value={date} onChange={setDate} onEnter={save} />
      <label className="at-field at-grow">
        Label
        <input className="at-input strong" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} onKeyDown={enter} />
      </label>
      <label className="at-field at-grow">
        Lieu
        <input className="at-input" value={place} maxLength={200} onChange={(e) => setPlace(e.target.value)} onKeyDown={enter} />
      </label>
      <button className="btn primary" disabled={!changed || !valid || p.busy} onClick={save}>Enregistrer</button>
      {!valid && <span className="error">Année (4 chiffres) et label obligatoires, sans « / ».</span>}
    </div>
  );
}

/** Date et lieu d'une photo : ceux du groupe, ou les siens. */
function PhotoDate(p: { photo: AtelierPhoto; group: Group; busy: boolean; onSave: (patch: Partial<AtelierPhoto>) => unknown }) {
  const own = !!(p.photo.date || p.photo.place);
  const [open, setOpen] = useState(own);
  const [date, setDate] = useState(dateFields(p.photo.date ?? p.group.date));
  const [place, setPlace] = useState(p.photo.place ?? p.group.place ?? "");
  const iso = groupDate(...date);
  return (
    <div className="at-block">
      <span className="at-label">Date et lieu</span>
      {!open ? (
        <>
          <span>
            {formatGroupDate(p.group.date)}
            {p.group.place && ` · ${p.group.place}`} <span className="at-meta">(ceux du groupe)</span>
          </span>
          <button className="btn small" onClick={() => setOpen(true)}>Autre date ou lieu pour cette photo</button>
        </>
      ) : (
        <div className="at-own-form">
          <div className="at-row">
            <DateFields value={date} onChange={setDate} />
            <label className="at-field at-grow">
              Lieu
              <input className="at-input" value={place} maxLength={200} onChange={(e) => setPlace(e.target.value)} />
            </label>
          </div>
          {!iso && <span className="error">Année (4 chiffres) obligatoire.</span>}
          <div className="at-row">
            <button className="btn small primary" disabled={!iso || p.busy} onClick={() => p.onSave({ date: iso, place: place.trim() || null })}>
              Enregistrer
            </button>
            <button
              className="btn small"
              disabled={p.busy}
              onClick={() => {
                if (own) p.onSave({ date: null, place: null });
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
