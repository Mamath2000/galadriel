import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmt, photos as nPhotos } from "../library/api";
import { href } from "../router";
import { atelier, groupLine, isDone, missingText, type AtelierPhoto, type Group, type LotSummary, type RunStatus } from "./api";
import "./atelier.css";
import { ExportDialog, RunReport } from "./Export";
import { GroupEdit } from "./GroupEdit";
import { TileImage } from "./Mosaic";
import { ResetDialog } from "./ResetDialog";
import { Steps } from "./Steps";

const SHOWN = 12; // photos d'une carte repliée

interface Data {
  photos: Map<string, AtelierPhoto>; // validées, de tous les lots
  groups: Group[];
  lots: LotSummary[];
}

/** Les cartes ne changent pas de place tant que l'écran est ouvert : un groupe créé arrive à la fin, un groupe renommé ou
 * redaté reste où il est. L'ordre du serveur (date, puis nom) revient à l'ouverture suivante. */
const inPlace = (groups: Group[], shown: Group[] = []) => {
  const rank = new Map(shown.map((g, i) => [g.id, i]));
  return [...groups].sort((a, b) => (rank.get(a.id) ?? shown.length) - (rank.get(b.id) ?? shown.length));
};

/** Atelier, étape 4 (homelab#490) : les groupes validés de tous les lots. Les modifier, les fusionner, en créer un avec des
 * photos choisies, puis exporter. On sélectionne des groupes (fusion, export) ou des photos, jamais les deux. */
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
  const [exporting, setExporting] = useState(false);
  const [resetting, setResetting] = useState<{ group: Group; busy: boolean; error: string | null } | null>(null);

  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const [ph, pl, ls] = await Promise.all([atelier.photos("checked"), atelier.plan(), atelier.lots()]);
      if (n !== seq.current) return; // dépassée
      setData((prev) => ({ photos: new Map(ph.photos.map((p) => [p.id, p])), groups: inPlace(pl.groups, prev?.groups), lots: ls.lots }));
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
  const sel = groups.flatMap((g) => g.photos.filter((x) => selected.has(x))); // dans l'ordre affiché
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
  const pickPhoto = (g: Group, id: string, range: boolean) => {
    const next = new Set(selected);
    const from = range && anchor ? g.photos.indexOf(anchor) : -1;
    const to = g.photos.indexOf(id);
    if (from >= 0) for (const x of g.photos.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(x);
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
  const create = () => act(async () => setEditing((await atelier.createGroup({ photos: sel })).id)); // ouvert : à nommer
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
  const movable = groups.filter((g) => !sel.length || !sel.every((x) => g.photos.includes(x)));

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
            <p key={g.id} className="at-inbox">
              <span className="at-grow">Le groupe « {g.name} » n'a plus de photo.</span>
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
                photos={g.photos.map((x) => data.photos.get(x)).filter((p): p is AtelierPhoto => !!p)}
                picked={picked.has(g.id)}
                selected={selected}
                open={open.has(g.id)}
                frozen={frozen}
                editing={editing === g.id}
                onPick={() => pickGroup(g)}
                onPhoto={(id, range) => pickPhoto(g, id, range)}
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
            {groups.length > 0 && (
              <button className="at-newzone" disabled={!sel.length || frozen} onClick={create}>
                <span className="at-newzone-title">+ Nouveau groupe</span>
                <span className="at-meta">{sel.length ? `Grouper ${sel.length > 1 ? `les ${fmt(sel.length)} photos sélectionnées` : "la photo sélectionnée"}` : "Sélectionnez d'abord des photos"}</span>
              </button>
            )}
          </div>
        </main>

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
                <button className="btn small primary" disabled={frozen} onClick={create}>Nouveau groupe</button>
                {movable.length > 0 && (
                  <select className="at-input at-sort-move" aria-label="Déplacer la sélection vers un groupe" value="" disabled={frozen} onChange={(e) => act(() => atelier.addToGroup(e.target.value, sel, keep))}>
                    <option value="">Déplacer vers…</option>
                    {movable.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                  </select>
                )}
              </>
            )}
            {(chosen.length > 1 || (sel.length > 0 && movable.length > 0)) && (
              <div className="seg at-seg" role="radiogroup" aria-label={chosen.length ? "Date, lieu et tags des photos fusionnées" : "Date, lieu et tags des photos déplacées"}>
                <label className={keep ? "on" : ""} title="Elles gardent la date, le lieu et les tags de leur groupe actuel">
                  <input type="radio" name="keep" checked={keep} onChange={() => setKeep(true)} />
                  Garder leurs propriétés
                </label>
                <label className={!keep ? "on" : ""} title="Elles prennent la date, le lieu et les tags du groupe d'arrivée, sauf ce qui est saisi sur elles">
                  <input type="radio" name="keep" checked={!keep} onChange={() => setKeep(false)} />
                  Prendre celles du groupe
                </label>
              </div>
            )}
            <div className="at-grow" />
            <button className="btn small" onClick={clear}>Désélectionner</button>
          </footer>
        )}
      </div>

      {exporting && (
        <ExportDialog
          scope={scope}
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

/** Un groupe validé : ses valeurs (ou leur saisie, `children`), puis ses photos, à sélectionner. */
function Card(p: {
  group: Group;
  photos: AtelierPhoto[];
  picked: boolean;
  selected: ReadonlySet<string>;
  open: boolean;
  frozen: boolean;
  editing: boolean;
  onPick: () => void;
  onPhoto: (id: string, range: boolean) => void;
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
    <section ref={box} className={`at-gvalid${p.picked ? " on" : ""}`} aria-label={g.name}>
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
        {shown.map((x) => (
          <button
            key={x.id}
            className={`at-tile${p.selected.has(x.id) ? " on" : ""}`}
            aria-pressed={p.selected.has(x.id)}
            aria-label={x.name}
            title={x.name}
            onClick={(e) => p.onPhoto(x.id, e.shiftKey)}
          >
            <TileImage photo={x} />
            {(x.date || x.place || x.inherited) && <span className="at-owndot" title={x.date || x.place ? "A ses propres valeurs" : "Garde des valeurs de son ancien groupe"} />}
            {p.selected.has(x.id) && <span className="at-tile-ok" aria-hidden="true">✓</span>}
          </button>
        ))}
        {p.photos.length > SHOWN && (
          <button className="btn at-gmore" aria-expanded={p.open} onClick={p.onOpen}>{p.open ? "Replier" : `+ ${fmt(p.photos.length - shown.length)}`}</button>
        )}
      </div>
    </section>
  );
}
