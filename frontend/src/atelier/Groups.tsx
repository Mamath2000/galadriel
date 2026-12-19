import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmt, photos as nPhotos } from "../library/api";
import { href } from "../router";
import { atelier, groupLine, isDone, missingText, type AtelierPhoto, type Group, type LotSummary, type RunStatus } from "./api";
import "./atelier.css";
import { useDrag } from "./drag";
import { ExifDialog } from "./ExifDialog";
import { ExportDialog, RunReport } from "./Export";
import { GroupEdit } from "./GroupEdit";
import { Lightbox, Loupe, TileImage } from "./Mosaic";
import { ResetDialog } from "./ResetDialog";
import { Steps } from "./Steps";
import { Tray } from "./Tray";

const SHOWN = 12; // photos d'une carte repliée
const NEW = "new"; // zones où déposer, avec les identifiants des groupes
const TRAY = "tray";

interface Data {
  photos: Map<string, AtelierPhoto>; // validées, de tous les lots
  groups: Group[];
  waiting: string[]; // zone d'attente, dans l'ordre où on les a sorties
  lots: LotSummary[];
}

/** Les cartes ne changent pas de place tant que l'écran est ouvert : un groupe créé arrive à la fin, un groupe renommé ou
 * redaté reste où il est. L'ordre du serveur (date, puis nom) revient à l'ouverture suivante. */
const inPlace = (groups: Group[], shown: Group[] = []) => {
  const rank = new Map(shown.map((g, i) => [g.id, i]));
  return [...groups].sort((a, b) => (rank.get(a.id) ?? shown.length) - (rank.get(b.id) ?? shown.length));
};

/** Atelier, étape 4 (homelab#490) : les groupes validés de tous les lots. Les modifier, les fusionner, en créer un avec des
 * photos choisies, puis exporter. On sélectionne des groupes (fusion, export) ou des photos, jamais les deux. Une photo, ou
 * toute la sélection, se glisse dans un autre groupe, un nouveau, ou la zone d'attente (homelab#491). */
export function Groups({ onDone }: { onDone: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [run, setRun] = useState<RunStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set()); // groupes
  const [into, setInto] = useState<string | null>(null); // groupe gardé par la fusion
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set()); // photos
  const [anchor, setAnchor] = useState<string | null>(null);
  const [keep, setKeep] = useState(true); // les photos déplacées gardent les valeurs de leur ancien groupe
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set()); // cartes dépliées
  const [editing, setEditing] = useState<string | null>(null);
  const { drag, over, grab, zone } = useDrag();
  const [exporting, setExporting] = useState(false);
  const [zoom, setZoom] = useState<{ list: string[]; index: number } | null>(null); // photo en grand, dans sa liste
  const [exif, setExif] = useState<AtelierPhoto | null>(null);
  const [resetting, setResetting] = useState<{ group: Group; busy: boolean; error: string | null } | null>(null);

  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [ph, pl, ls] = await Promise.all([atelier.photos("checked"), atelier.plan(), atelier.lots()]);
      if (n !== seq.current) return; // dépassée
      setData((prev) => ({ photos: new Map(ph.photos.map((p) => [p.id, p])), groups: inPlace(pl.groups, prev?.groups), waiting: pl.waiting, lots: ls.lots }));
      if (pl.plan_error) setError(`plan.json illisible, à corriger à la main : ${pl.plan_error}`);
      setVersion((v) => v + 1);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void reload();
    atelier.runStatus().then(setRun).catch(() => {});
  }, [reload]);

  // Suivi de l'export.
  const running = !!run?.running;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(async () => {
      const st = await atelier.runStatus().catch(() => null);
      if (!st) return;
      setRun(st);
      if (!st.running) {
        onDone();
        void reload();
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [running, onDone, reload]);

  const groups = useMemo(() => data?.groups.filter(isDone) ?? [], [data]);
  const chosen = groups.filter((g) => picked.has(g.id));
  const tray = (data?.waiting ?? []).filter((x) => data!.photos.has(x));
  const grouped = groups.flatMap((g) => g.photos.filter((x) => selected.has(x))); // dans l'ordre affiché
  const sel = [...grouped, ...tray.filter((x) => selected.has(x))];
  const target = chosen.find((g) => g.id === into) ?? chosen[0];
  const scope = chosen.length ? chosen : groups;
  const ready = scope.filter((g) => !g.blocked.length).length;
  const aside = data?.lots.filter((l) => !l.todo).reduce((n, l) => n + l.discarded, 0) ?? 0; // à archiver à l'export
  const frozen = busy || running;

  const clear = () => {
    setPicked(new Set());
    setSelected(new Set());
    setAnchor(null);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement).closest("input, select, textarea, .dialog")) clear();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  const pickGroup = (g: Group) => {
    const next = new Set(picked);
    if (!next.delete(g.id)) next.add(g.id);
    clear();
    setPicked(next);
  };
  /** `list` : les photos du même groupe, ou de la zone d'attente, pour une plage. */
  const pickPhoto = (list: string[], id: string, range: boolean) => {
    const next = new Set(selected);
    const from = range && anchor ? list.indexOf(anchor) : -1;
    const to = list.indexOf(id);
    if (from >= 0) for (const x of list.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x);
    else if (!next.delete(id)) next.add(id);
    clear();
    setSelected(next);
    setAnchor(id);
  };

  const act = async (op: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await op();
      clear();
    } catch (e) {
      setError((e as Error).message);
    }
    await reload();
    setBusy(false);
  };
  const create = (ids: string[]) => act(async () => setEditing((await atelier.createGroup({ photos: ids })).id)); // ouvert : à nommer
  const addTo = (g: Group, ids: string[]) => {
    const coming = ids.filter((x) => !g.photos.includes(x));
    if (coming.length) void act(() => atelier.addToGroup(g.id, coming, keep));
  };
  const takeOut = (ids: string[]) => {
    const leaving = ids.filter((x) => !tray.includes(x));
    if (leaving.length) void act(() => atelier.putWaiting(leaving));
  };
  const merge = () => target && act(() => atelier.mergeGroups(target.id, chosen.filter((g) => g !== target).map((g) => g.id), keep));

  const reset = async () => {
    if (!resetting) return;
    const { group } = resetting;
    setResetting({ group, busy: true, error: null });
    try {
      await atelier.resetGroup(group.id);
      const lot = data?.photos.get(group.photos[0])?.lot;
      location.hash = href(lot ? { name: "atelier-lot", id: lot, group: group.id } : { name: "atelier" });
    } catch (e) {
      setResetting({ group, busy: false, error: (e as Error).message });
    }
  };

  if (!data) return <><Steps current="group" />{error && <main className="page"><p className="error">{error}</p></main>}</>;

  const late = data.groups.filter((g) => !isDone(g) && g.photos.length > 0);
  const empty = data.groups.filter((g) => !g.photos.length && !g.missing.length);
  const todo = data.lots.filter((l) => l.todo > 0);
  const lateHref = href(todo.length === 1 ? { name: "atelier-edit", id: todo[0].id } : { name: "atelier" });
  const exportLabel = ready || !aside ? `Exporter ${fmt(ready)} groupe${ready > 1 ? "s" : ""}…` : "Archiver les mises de côté…";
  const movable = [...groups, ...empty].filter((g) => !sel.length || !sel.every((x) => g.photos.includes(x)));

  const tile = (x: AtelierPhoto, list: string[]) => {
    const on = selected.has(x.id);
    const pick = (range: boolean) => pickPhoto(list, x.id, range);
    return (
      <div
        key={x.id}
        role="button"
        tabIndex={0}
        className={`at-tile${on ? " on" : ""}${drag.includes(x.id) ? " dragging" : ""}`}
        aria-pressed={on}
        aria-label={x.name}
        title={x.name}
        onClick={(e) => pick(e.shiftKey)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          pick(e.shiftKey);
        }}
        {...grab(frozen ? [] : on ? sel : [x.id])}
      >
        <TileImage photo={x} />
        <span className="at-tile-tools" onClick={(e) => e.stopPropagation()}>
          <button className="at-tool full" aria-label={`Agrandir ${x.name}`} title="Agrandir" onClick={() => setZoom({ list, index: list.indexOf(x.id) })}>
            <Loupe />
          </button>
          <button className="at-tool info" aria-label={`Données EXIF de ${x.name}`} title="Données EXIF" onClick={() => setExif(x)}>
            i
          </button>
        </span>
        {(x.date || x.place || x.inherited) && <span className="at-owndot" title={x.date || x.place ? "A ses propres valeurs" : "Garde des valeurs de son ancien groupe"} />}
        {on && <span className="at-tile-ok" aria-hidden="true">✓</span>}
      </div>
    );
  };
  const photosOf = (ids: string[]) => ids.map((x) => data.photos.get(x)).filter((p): p is AtelierPhoto => !!p);
  const from = (p: AtelierPhoto) => {
    const g = data.groups.find((x) => x.id === p.waiting?.group); // son nom a pu changer depuis
    return g ? (g.label ?? g.name) : (p.waiting?.name ?? "");
  };
  const held = drag.length || sel.length;

  return (
    <>
      <Steps current="group" version={version} />
      <div className="at-gscreen">
        <header className="at-mhead">
          <div className="at-vtitle">
            <h1>{groups.length > 1 ? `${fmt(groups.length)} groupes validés` : groups.length ? "1 groupe validé" : "Aucun groupe validé"}</h1>
            <span className="at-meta">
              De tous les lots, retouche terminée.{" "}
              {late.length > 0 && (
                <a className="at-link" href={lateHref}>
                  {late.length > 1 ? `${fmt(late.length)} groupes ne sont` : "1 groupe n'est"} pas encore validé{late.length > 1 ? "s" : ""}, {nPhotos(late.reduce((n, g) => n + g.photos.length, 0)).toLowerCase()}
                </a>
              )}
            </span>
          </div>
          <div className="at-grow" />
          <button className="btn primary" disabled={frozen || (!scope.length && !aside)} onClick={() => setExporting(true)}>{exportLabel}</button>
        </header>

        <main className="at-gmain">
          {error && <p className="error">{error}</p>}
          {run && <RunReport run={run} />}
          {empty.map((g) => (
            <p key={g.id} className={`at-inbox at-gempty${over === g.id ? " drop" : ""}`} {...zone(g.id, (ids) => addTo(g, ids), !frozen)}>
              <span className="at-grow">Le groupe « {g.name} » n'a plus de photo : glissez-en ici, ou supprimez-le.</span>
              <button className="btn small" disabled={frozen} onClick={() => act(() => atelier.deleteGroup(g.id))}>Supprimer</button>
            </p>
          ))}
          {!groups.length && (
            <div className="at-empty">
              Un groupe arrive ici quand toutes ses photos sont validées à l'étape Retoucher. <a href={lateHref}>{todo.length === 1 ? "Retoucher" : "Lots"}</a>
            </div>
          )}
          <div className="at-gcards">
            {groups.map((g) => (
              <Card
                key={g.id}
                group={g}
                photos={photosOf(g.photos)}
                picked={picked.has(g.id)}
                tile={(x) => tile(x, g.photos)}
                over={over === g.id}
                drop={zone(g.id, (ids) => addTo(g, ids), !frozen)}
                open={open.has(g.id)}
                frozen={frozen}
                editing={editing === g.id}
                onPick={() => pickGroup(g)}
                onOpen={() => setOpen((s) => new Set(s.has(g.id) ? [...s].filter((x) => x !== g.id) : [...s, g.id]))}
                onEdit={() => setEditing(g.id)}
              >
                <GroupEdit
                  group={g}
                  busy={frozen}
                  onCancel={() => setEditing(null)}
                  onReset={() => setResetting({ group: g, busy: false, error: null })}
                  onSave={async (body) => {
                    await atelier.editGroup(g.id, body);
                    await reload();
                    setEditing(null);
                  }}
                />
              </Card>
            ))}
            {(groups.length > 0 || tray.length > 0) && (
              <button className={`at-newzone${over === NEW ? " drop" : ""}`} disabled={!held || frozen} onClick={() => create(sel)} {...zone(NEW, create, !frozen)}>
                <span className="at-newzone-title">+ Nouveau groupe</span>
                <span className="at-meta">
                  {drag.length
                    ? `Déposer ici ${drag.length > 1 ? `les ${fmt(drag.length)} photos` : "la photo"}`
                    : sel.length
                      ? `Grouper ${sel.length > 1 ? `les ${fmt(sel.length)} photos sélectionnées` : "la photo sélectionnée"}`
                      : "Glissez des photos ici, ou sélectionnez-les d'abord"}
                </span>
              </button>
            )}
          </div>
        </main>

        <div className="at-gbottom">
          {(chosen.length > 0 || sel.length > 0) && (
            <footer className="at-mfoot at-gfoot">
              <strong>
                {chosen.length ? (chosen.length > 1 ? `${fmt(chosen.length)} groupes sélectionnés` : "1 groupe sélectionné") : sel.length > 1 ? `${fmt(sel.length)} photos sélectionnées` : "1 photo sélectionnée"}
              </strong>
              {chosen.length > 1 && target && (
                <>
                  <label className="at-row at-meta">
                    Fusionner dans
                    <select className="at-input at-sort-move" value={target.id} disabled={frozen} onChange={(e) => setInto(e.target.value)}>
                      {chosen.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </label>
                  <button className="btn small primary" disabled={frozen} onClick={merge}>Fusionner</button>
                  <span className="at-meta">Le nom, la date, le lieu, les tags et les options de ce groupe sont gardés.</span>
                </>
              )}
              {sel.length > 0 && (
                <>
                  <button className="btn small primary" disabled={frozen} onClick={() => create(sel)}>Nouveau groupe</button>
                  {movable.length > 0 && (
                    <select className="at-input at-sort-move" aria-label="Déplacer la sélection vers un groupe" value="" disabled={frozen} onChange={(e) => addTo(movable.find((g) => g.id === e.target.value)!, sel)}>
                      <option value="">Déplacer vers…</option>
                      {movable.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  )}
                  {grouped.length > 0 && <button className="btn small" disabled={frozen} title="Vers la zone d'attente" onClick={() => takeOut(grouped)}>Sortir du groupe</button>}
                </>
              )}
              <div className="at-grow" />
              <button className="btn small" onClick={clear}>Désélectionner</button>
            </footer>
          )}
          {(groups.length > 0 || tray.length > 0) && (
            <Tray photos={photosOf(tray)} from={from} tile={(x) => tile(x, tray)} drop={zone(TRAY, takeOut, !frozen)} over={over === TRAY} keep={keep} onKeep={setKeep} />
          )}
        </div>
      </div>

      {exif && <ExifDialog photo={exif} onClose={() => setExif(null)} />}
      {zoom && (
        <Lightbox
          list={photosOf(zoom.list)}
          index={zoom.index}
          onIndex={(index) => setZoom({ ...zoom, index })}
          onClose={() => setZoom(null)}
          src={(x) => atelier.rendered(x.id, version)}
        />
      )}
      {exporting && (
        <ExportDialog
          scope={scope}
          waiting={tray.length}
          photoOf={(id) => data.photos.get(id)}
          onClose={() => setExporting(false)}
          onFix={(g) => {
            setExporting(false);
            setEditing(g.id);
          }}
          onStarted={(st) => {
            setExporting(false);
            setEditing(null);
            clear();
            setRun(st);
            if (!st.running) void reload(); // déjà fini
          }}
        />
      )}
      {resetting && (
        <ResetDialog
          name={resetting.group.name}
          checked={resetting.group.photos.length}
          lots={resetting.group.lots}
          busy={resetting.busy}
          error={resetting.error}
          onClose={() => setResetting(null)}
          onConfirm={reset}
        />
      )}
    </>
  );
}

/** Un groupe validé : ses valeurs (ou leur saisie, `children`), puis ses photos, à sélectionner ou à glisser. */
function Card(p: {
  group: Group;
  photos: AtelierPhoto[];
  picked: boolean;
  tile: (photo: AtelierPhoto) => React.ReactNode;
  over: boolean; // on y glisse des photos
  drop: React.HTMLAttributes<HTMLElement>;
  open: boolean;
  frozen: boolean;
  editing: boolean;
  onPick: () => void;
  onOpen: () => void;
  onEdit: () => void;
  children: React.ReactNode;
}) {
  const g = p.group;
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (p.editing) box.current?.scrollIntoView({ block: "nearest" });
  }, [p.editing]);
  const missing = missingText(g);
  const kept = p.photos.filter((x) => x.kind === "phone").length;
  const exif = kept === p.photos.length ? "EXIF conservé" : kept ? `EXIF conservé pour ${fmt(kept)}, effacé pour ${fmt(p.photos.length - kept)}` : "EXIF effacé";
  const lots = [...new Set(p.photos.map((x) => x.lot_name))];
  const shown = p.open || p.photos.length <= SHOWN ? p.photos : p.photos.slice(0, SHOWN - 1);
  return (
    <section ref={box} className={`at-gvalid${p.picked ? " on" : ""}${p.over ? " drop" : ""}`} aria-label={g.name} {...p.drop}>
      {p.editing ? (
        p.children
      ) : (
        <div className="at-gvalid-head">
          <input type="checkbox" aria-label={`Sélectionner ${g.name}`} checked={p.picked} onChange={p.onPick} />
          <div className="at-grow">
            <div className="at-row">
              <h2>{g.label ?? g.name}</h2>
              {missing && <button className="at-temp on" disabled={p.frozen} onClick={p.onEdit}>À compléter : {missing}</button>}
            </div>
            <span className="at-gvalid-line">{groupLine(g)}</span>
            <span className="at-meta">{[nPhotos(g.photos.length), exif, lots.length > 1 ? `${lots.length} lots` : `lot ${lots[0]}`].join(" · ")}</span>
            {!missing && g.blocked.map((b) => <span key={b} className="at-warn">Pas exportable : {b}.</span>)}
            {g.exists && <span className="at-meta">Dossier déjà dans la bibliothèque : la numérotation y continuera.</span>}
            {g.missing.length > 0 && <span className="error">{g.missing.length} photo(s) absente(s) de l'atelier.</span>}
          </div>
          <a className="btn small" href={href({ name: "atelier-review", id: g.id })} title="Ordre et détail des photos">Ordre</a>
          <button className="btn small" disabled={p.frozen} onClick={p.onEdit}>Modifier</button>
        </div>
      )}
      <div className="at-gphotos">
        {shown.map(p.tile)}
        {p.photos.length > SHOWN && (
          <button className="btn at-gmore" aria-expanded={p.open} onClick={p.onOpen}>{p.open ? "Replier" : `+ ${fmt(p.photos.length - shown.length)}`}</button>
        )}
      </div>
    </section>
  );
}
