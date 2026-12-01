import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { href } from "../router";
import { CATEGORIES, formatDate, library, type PhotoDetail, type PhotoItem, type YearDetail } from "./api";
import { useAuth } from "../auth/AuthProvider";
import { PhotoEditor } from "./PhotoEditor";
import { TagPicker } from "./TagPicker";

/** Liste parcourue par la visionneuse : les photos de l'écran d'où on l'ouvre (une page chargée, plus la suite). */
interface Source {
  items: PhotoItem[];
  more?: () => Promise<PhotoItem[]>; // photos suivantes de la même liste, [] quand il n'y en a plus
}

interface Ctx {
  open: (uid: string, source: Source) => void;
}

const ViewerContext = createContext<Ctx>({ open: () => {} });
export const useViewer = () => useContext(ViewerContext);

const ABBR = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];
const SOURCE_LABEL: Record<string, string> = {
  exif: "Lue dans les métadonnées du fichier.",
  path: "Déduite du nom du dossier ou du fichier.",
  manual: "Saisie dans Galadriel.",
  unknown: "Aucune date dans le fichier ni dans le chemin.",
};
const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.value, c.label]));

/** `?photo=<uid>` dans l'adresse : la visionneuse est ouverte (retour arrière : fermée, lien partageable). */
function photoParam(): string | null {
  const q = location.hash.split("?")[1] ?? "";
  return new URLSearchParams(q).get("photo");
}

function withPhoto(uid: string | null): string {
  const [path, q = ""] = location.hash.split("?");
  const params = new URLSearchParams(q);
  if (uid) params.set("photo", uid);
  else params.delete("photo");
  const s = params.toString();
  return `${path || "#/"}${s ? `?${s}` : ""}`;
}

export function ViewerProvider({ children, onChanged }: { children: React.ReactNode; onChanged: () => void }) {
  const [uid, setUid] = useState<string | null>(photoParam);
  const [source, setSource] = useState<Source | null>(null);
  const pushed = useRef(false); // ouverte depuis l'appli : fermer = revenir en arrière
  const changed = useRef(false);

  useEffect(() => {
    const on = () => setUid(photoParam());
    addEventListener("hashchange", on);
    addEventListener("popstate", on);
    return () => {
      removeEventListener("hashchange", on);
      removeEventListener("popstate", on);
    };
  }, []);

  useEffect(() => {
    if (!uid && changed.current) {
      changed.current = false;
      onChanged();
    }
  }, [uid, onChanged]);

  const open = useCallback((next: string, src: Source) => {
    setSource(src);
    history.pushState(null, "", withPhoto(next));
    pushed.current = true;
    setUid(next);
  }, []);

  const show = useCallback((next: string) => {
    history.replaceState(null, "", withPhoto(next));
    setUid(next);
  }, []);

  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      history.back();
    } else {
      history.replaceState(null, "", withPhoto(null));
      setUid(null);
    }
  }, []);

  const ctx = useMemo(() => ({ open }), [open]);
  return (
    <ViewerContext.Provider value={ctx}>
      {children}
      {uid && <Viewer uid={uid} source={source} onShow={show} onClose={close} onChanged={() => (changed.current = true)} />}
    </ViewerContext.Provider>
  );
}

function Viewer(p: { uid: string; source: Source | null; onShow: (uid: string) => void; onClose: () => void; onChanged: () => void }) {
  const { canEdit } = useAuth(); // lecteur : consultation seule, ni modification ni fichiers d'origine
  const [list, setList] = useState<PhotoItem[]>(p.source?.items ?? []);
  const [ended, setEnded] = useState(!p.source?.more);
  const [detail, setDetail] = useState<PhotoDetail | null>(null);
  const [year, setYear] = useState<YearDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tagging, setTagging] = useState(false);
  const [editing, setEditing] = useState(false); // éditeur de photo (rotation, miroir, métadonnées)
  const [rev, setRev] = useState(0); // incrémenté à chaque enregistrement de l'éditeur : recharge l'image
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const moreRef = useRef(p.source?.more);

  const reload = useCallback(() => {
    return library
      .photo(p.uid)
      .then((d) => {
        setDetail(d);
        setError(null);
        return d;
      })
      .catch((e) => {
        setError((e as Error).message);
        return null;
      });
  }, [p.uid]);

  useEffect(() => {
    setLoaded(false);
    reload();
  }, [reload]);

  // Lien direct (sans écran d'origine) : on parcourt le dossier de la photo, par date.
  useEffect(() => {
    if (list.length || !detail) return;
    let cursor: string | null = null;
    let done = false;
    moreRef.current = async () => {
      if (done) return [];
      const page = await library.photos({ folder: detail.folder.id }, cursor, 200);
      cursor = page.next;
      done = !page.next;
      return page.items;
    };
    moreRef.current().then((items) => {
      setList(items);
      setEnded(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.folder.id]);

  const index = list.findIndex((i) => i.uid === p.uid);

  // Fin de liste chargée : on demande la suite à l'écran d'origine.
  useEffect(() => {
    if (ended || index < 0 || index < list.length - 3 || !moreRef.current) return;
    let live = true;
    moreRef.current().then((items) => {
      if (!live) return;
      if (!items.length) setEnded(true);
      else setList((prev) => [...prev, ...items.filter((i) => !prev.some((x) => x.uid === i.uid))]);
    });
    return () => {
      live = false;
    };
  }, [index, list.length, ended]);

  const y = detail?.taken_at ? new Date(detail.taken_at).getFullYear() : null;
  useEffect(() => {
    if (y === null) return setYear(null);
    library.year(y).then(setYear).catch(() => setYear(null));
  }, [y]);

  const prev = index > 0 ? list[index - 1] : undefined;
  const next = index >= 0 && index < list.length - 1 ? list[index + 1] : undefined;

  // Images voisines préchargées.
  useEffect(() => {
    for (const n of [prev, next]) if (n) new Image().src = library.image(n.uid);
  }, [prev, next]);

  const toggleFavorite = useCallback(async () => {
    if (!detail || !canEdit) return;
    await library.favorite(detail.uid, !detail.favorite);
    p.onChanged();
    reload();
  }, [detail, p, reload, canEdit]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (tagging || editing || el.closest("input, textarea, select")) return;
      if (e.key === "ArrowLeft" && prev) p.onShow(prev.uid);
      else if (e.key === "ArrowRight" && next) p.onShow(next.uid);
      else if (e.key === "Escape") p.onClose();
      else if (e.key.toLowerCase() === "f") toggleFavorite();
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [prev, next, p, tagging, editing, toggleFavorite]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const save = async (fields: { date?: string | null; place?: string | null; description?: string | null }) => {
    setBusy(true);
    try {
      setDetail(await library.editPhoto(p.uid, fields));
      setError(null);
      p.onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const tag = async (add: { name: string; category: PhotoDetail["tags"][number]["category"] }[], remove: typeof add = []) => {
    setBusy(true);
    try {
      const r = await library.applyTags({ uids: [p.uid] }, add, remove);
      if (r.failed.length) setError(r.failed[0].error);
      setTagging(false);
      p.onChanged();
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const imageSrc = rev ? `${library.image(p.uid)}?v=${rev}` : library.image(p.uid);
  const strip = index >= 0 ? list.slice(Math.max(0, index - 7), index + 8) : [];
  const month = detail?.taken_at && detail.precision && detail.precision !== "year" ? new Date(detail.taken_at).getMonth() : null;
  const max = Math.max(1, ...(year?.months.map((m) => m.count) ?? []));
  const item: PhotoItem | null = detail && { ...detail, folder_id: detail.folder.id, folder: detail.folder.name };
  const when = item ? formatDate(item) : "";
  const position = index >= 0 ? `${index + 1} sur ${list.length}${ended ? "" : "+"}` : "";

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Visionneuse">
      <section className="vw-stage">
        <header className="vw-head">
          <button className="btn" onClick={p.onClose}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M15 6l-6 6 6 6" />
            </svg>
            Retour
          </button>
          <div className="vw-title">
            <span className="t">{detail?.folder.name || "Bibliothèque"}</span>
            <span className="s">{[when, position].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="vw-actions">
            {canEdit && (
            <>
            <button className={`icon-btn ${detail?.favorite ? "fav" : ""}`} aria-pressed={!!detail?.favorite} aria-label={detail?.favorite ? "Retirer des favoris (F)" : "Ajouter aux favoris (F)"} onClick={toggleFavorite} disabled={!detail}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill={detail?.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z" />
              </svg>
            </button>
            <button className="icon-btn" aria-label="Modifier la photo : rotation, miroir, date, lieu…" title="Modifier la photo" onClick={() => setEditing(true)} disabled={!detail || busy}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 20h4L19 9l-4-4L4 16z" />
                <path d="M13.5 6.5l4 4" />
              </svg>
            </button>
            <button className="icon-btn" aria-label="Ajouter un tag" onClick={() => setTagging(true)} disabled={!detail || busy}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 12V4h8l10 10-8 8z" />
                <circle cx="7.5" cy="8.5" r="1.2" />
              </svg>
            </button>
            <a className="icon-btn" aria-label="Télécharger l'original" href={library.original(p.uid)} download>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 4v11M7 11l5 5 5-5M5 20h14" />
              </svg>
            </a>
            </>
            )}
          </div>
        </header>

        <div className="vw-image">
          {!loaded && <span className="vw-loading">Chargement…</span>}
          <img key={p.uid} src={imageSrc} alt={detail?.description ?? detail?.file_name ?? ""} onLoad={() => setLoaded(true)} style={{ opacity: loaded ? 1 : 0 }} />
          {prev && (
            <button className="vw-nav prev" aria-label="Photo précédente (←)" onClick={() => p.onShow(prev.uid)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 6l-6 6 6 6" />
              </svg>
            </button>
          )}
          {next && (
            <button className="vw-nav next" aria-label="Photo suivante (→)" onClick={() => p.onShow(next.uid)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 6l6 6-6 6" />
              </svg>
            </button>
          )}
        </div>

        <div className="vw-strip">
          {strip.map((s) => (
            <button key={s.uid} className={`vw-thumb ${s.uid === p.uid ? "on" : ""}`} aria-label={`Photo ${list.indexOf(s) + 1}, ${formatDate(s)}`} aria-current={s.uid === p.uid ? "true" : undefined} onClick={() => p.onShow(s.uid)}>
              <img src={library.thumb(s.uid)} alt="" loading="lazy" />
            </button>
          ))}
        </div>

        <div className="vw-frise">
          <span className="y">{y ?? "Sans date"}</span>
          <div className="bars" role="img" aria-label={y ? `Position dans l'année : ${when}` : "Photo sans date"}>
            {ABBR.map((a, i) => {
              const n = year?.months[i]?.count ?? 0;
              return (
                <div key={a} className={`m ${i === month ? "on" : ""}`}>
                  <div className="bar" style={{ height: n ? Math.max(3, Math.round((n / max) * 22)) : 2 }} />
                  <div className="abbr">{a}</div>
                </div>
              );
            })}
          </div>
          <span className="d">{y && month === null ? `${when} · mois inconnu` : when}</span>
        </div>
      </section>

      <aside className="vw-info" aria-label="Informations sur la photo">
        <h2>Informations</h2>
        {error && <p className="error" role="alert">{error}</p>}
        {detail && (
          <>
            <EditableDate detail={detail} when={when} busy={busy} readOnly={!canEdit} onSave={(v) => save({ date: v })} />
            <EditableText label="Lieu" value={detail.place} placeholder="Ville, région…" busy={busy} readOnly={!canEdit} onSave={(v) => save({ place: v })}>
              {detail.lat !== null && detail.lon !== null && (
                <a className="vw-gps" href={`https://www.openstreetmap.org/?mlat=${detail.lat}&mlon=${detail.lon}#map=14/${detail.lat}/${detail.lon}`} target="_blank" rel="noreferrer">
                  GPS {detail.lat.toFixed(4)}, {detail.lon.toFixed(4)} · voir sur la carte
                </a>
              )}
            </EditableText>
            <EditableText label="Description" value={detail.description} placeholder="Ajouter une description" multiline busy={busy} readOnly={!canEdit} onSave={(v) => save({ description: v })} />

            <div className="vw-block">
              <span className="lbl">Tags</span>
              <div className="vw-chips">
                {detail.tags.map((t) => (
                  <span key={t.id} className="tag" title={CAT_LABEL[t.category]}>
                    <a href={href({ name: "tag", id: t.id })} onClick={p.onClose}>
                      {t.name}
                    </a>
                    {canEdit && (
                      <button aria-label={`Retirer le tag ${t.name}`} disabled={busy} onClick={() => tag([], [{ name: t.name, category: t.category }])}>
                        ×
                      </button>
                    )}
                  </span>
                ))}
                {canEdit && (
                  <button className="tag add" onClick={() => setTagging(true)} disabled={busy}>
                    + tag
                  </button>
                )}
              </div>
            </div>

            <div className="vw-block">
              <span className="lbl">Dans les albums (d'après les tags)</span>
              <div className="vw-chips">
                {detail.albums.length ? detail.albums.map((a) => <span key={a.id} className="album">{a.name}</span>) : <span className="muted">Aucun album</span>}
              </div>
            </div>

            <dl className="vw-file">
              <dt>Fichier</dt>
              <dd>
                {canEdit ? (
                  <a href={library.original(detail.uid)} download>
                    {detail.file_name}
                  </a>
                ) : (
                  detail.file_name
                )}
              </dd>
              {detail.width && detail.height && (
                <>
                  <dt>Taille</dt>
                  <dd>
                    {detail.width} × {detail.height} · {(detail.size / 1048576).toFixed(1).replace(".", ",")} Mo
                  </dd>
                </>
              )}
              <dt>Original</dt>
              <dd>
                {detail.raw_path ? (
                  canEdit ? (
                    <a href={library.original(detail.uid, true)} download>
                      RAW conservé ({detail.raw_path.split("/").pop()})
                    </a>
                  ) : (
                    "RAW conservé"
                  )
                ) : (
                  "Pas de RAW"
                )}
              </dd>
              <dt>Dossier</dt>
              <dd>
                <a href={href({ name: "folder", id: detail.folder.id })} onClick={p.onClose}>
                  {detail.folder.rel_path || "Bibliothèque"}
                </a>
              </dd>
              {canEdit && (
                <>
                  <dt>Historique</dt>
                  <dd>
                    <a href={href({ name: "history", photo: detail.uid })} onClick={p.onClose}>
                      Modifications de cette photo
                    </a>
                  </dd>
                </>
              )}
            </dl>
          </>
        )}
      </aside>

      {editing && detail && (
        <PhotoEditor
          detail={detail}
          src={imageSrc}
          onClose={() => setEditing(false)}
          onSaved={(d) => {
            setDetail(d);
            setRev((v) => v + 1);
            setEditing(false);
            p.onChanged();
          }}
        />
      )}
      {tagging && detail && (
        <TagPicker busy={busy} target="Pour cette photo" onClose={() => setTagging(false)} onSubmit={(t) => tag([t])} />
      )}
    </div>
  );
}

function EditableDate(p: { detail: PhotoDetail; when: string; busy: boolean; readOnly?: boolean; onSave: (v: string | null) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const d = p.detail;
  const start = () => {
    setValue(isoInput(d));
    setEditing(true);
  };
  useEffect(() => setEditing(false), [d.uid]);
  return (
    <div className="vw-block">
      <div className="vw-row">
        <span className="lbl">Date</span>
        {!editing && !p.readOnly && (
          <button className="mini" onClick={start} disabled={p.busy}>
            Modifier
          </button>
        )}
      </div>
      {editing ? (
        <form
          className="vw-edit"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await p.onSave(value.trim() || null)) setEditing(false);
          }}
        >
          <input aria-label="Date de la prise de vue" value={value} onChange={(e) => setValue(e.target.value)} placeholder="1985, 1985-07, 1985-07-14 ou 1985-07-14 15:30" autoFocus />
          <div className="vw-edit-actions">
            <button type="button" className="mini" onClick={() => setEditing(false)}>
              Annuler
            </button>
            <button type="submit" className="mini primary" disabled={p.busy}>
              Enregistrer
            </button>
          </div>
          <span className="hint">Une année ou un mois suffit. Vide : la date est effacée du fichier.</span>
        </form>
      ) : (
        <>
          <div className="vw-date">{p.when}</div>
          <div className="hint">
            {SOURCE_LABEL[d.date_source] ?? ""}
            {d.precision === "year" && " Précision : l'année."}
            {d.precision === "month" && " Précision : le mois."}
          </div>
        </>
      )}
    </div>
  );
}

function EditableText(p: {
  label: string;
  value: string | null;
  placeholder: string;
  multiline?: boolean;
  busy: boolean;
  readOnly?: boolean;
  onSave: (v: string | null) => Promise<boolean>;
  children?: React.ReactNode;
}) {
  const [value, setValue] = useState(p.value ?? "");
  useEffect(() => setValue(p.value ?? ""), [p.value]);
  const dirty = value.trim() !== (p.value ?? "");
  const id = `vw-${p.label}`;
  const Input = p.multiline ? "textarea" : "input";
  return (
    <form
      className="vw-block"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) p.onSave(value.trim() || null);
      }}
    >
      <label className="lbl" htmlFor={id}>
        {p.label}
      </label>
      <Input
        id={id}
        className="vw-input"
        value={value}
        readOnly={p.readOnly}
        placeholder={p.readOnly ? "" : p.placeholder}
        rows={p.multiline ? 2 : undefined}
        onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValue(e.target.value)}
        onKeyDown={(e: React.KeyboardEvent) => {
          if (e.key === "Escape") setValue(p.value ?? "");
          if (p.multiline && e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (dirty) p.onSave(value.trim() || null);
          }
        }}
      />
      {dirty && (
        <div className="vw-edit-actions">
          <button type="button" className="mini" onClick={() => setValue(p.value ?? "")}>
            Annuler
          </button>
          <button type="submit" className="mini primary" disabled={p.busy}>
            Enregistrer
          </button>
        </div>
      )}
      {p.children}
    </form>
  );
}

/** Date actuelle au format de saisie, à sa précision. */
function isoInput(d: PhotoDetail): string {
  if (!d.taken_at || !d.precision) return "";
  const [day, time] = d.taken_at.split("T");
  if (d.precision === "year") return day.slice(0, 4);
  if (d.precision === "month") return day.slice(0, 7);
  if (d.precision === "day") return day;
  return `${day} ${time.slice(0, 5)}`;
}

