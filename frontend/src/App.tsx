import { useCallback, useEffect, useRef, useState } from "react";
import { Export } from "./atelier/Export";
import { GroupReview } from "./atelier/GroupReview";
import { Lots } from "./atelier/Lots";
import { Check } from "./atelier/Check";
import { Orientation } from "./atelier/Orientation";
import { Regroup } from "./atelier/Regroup";
import { Verify } from "./atelier/Verify";
import { fmt, library, photos, type ScanStatus, type Summary } from "./library/api";
import { YearsView, YearView } from "./library/Explorer";
import { PhotoGrid } from "./library/PhotoGrid";
import { AlbumPage, Albums } from "./library/Albums";
import { Folders } from "./library/Folders";
import { SearchPage, TagPage } from "./library/Results";
import { Timeline } from "./library/Timeline";
import { ViewerProvider } from "./library/viewer";
import { href, useRoute, type Route } from "./router";

const VIEWS: { label: string; route: Route; match: Route["name"][] }[] = [
  { label: "Explorer", route: { name: "years" }, match: ["years", "year"] },
  { label: "Chronologie", route: { name: "timeline" }, match: ["timeline"] },
  { label: "Dossiers", route: { name: "folders" }, match: ["folders", "folder"] },
  { label: "Albums", route: { name: "albums" }, match: ["albums", "album"] },
  { label: "Atelier", route: { name: "atelier" }, match: ["atelier", "atelier-lot", "atelier-sense", "atelier-edit", "atelier-group", "atelier-review", "atelier-export"] },
];

export default function App() {
  const route = useRoute();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [version, setVersion] = useState(0); // incrémenté après un scan : les vues rechargent leurs données
  const [error, setError] = useState<string | null>(null);
  const poll = useRef<number>();

  const refresh = useCallback(() => {
    library.summary().then(setSummary).catch((e) => setError((e as Error).message));
  }, []);

  const watch = useCallback(() => {
    window.clearInterval(poll.current);
    poll.current = window.setInterval(async () => {
      const s = await library.scanStatus().catch(() => null);
      if (!s) return;
      setScan(s);
      if (!s.running) {
        window.clearInterval(poll.current);
        refresh();
        setVersion((v) => v + 1);
      }
    }, 1500);
  }, [refresh]);

  useEffect(() => {
    refresh();
    library.scanStatus().then((s) => {
      setScan(s);
      if (s.running) watch();
    });
    return () => window.clearInterval(poll.current);
  }, [refresh, watch]);

  const startScan = async () => {
    try {
      setScan(await library.scan());
      watch();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const changed = useCallback(() => {
    refresh();
    setVersion((v) => v + 1);
  }, [refresh]);

  return (
    <ViewerProvider onChanged={changed}>
    <div className="shell">
      <header className="topbar">
        <a className="brand" href={href({ name: "years" })}>
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
            <circle cx="12" cy="12" r="3" fill="var(--accent)" />
          </svg>
          Galadriel
        </a>
        <nav className="views" aria-label="Vues">
          {VIEWS.map((v) => (
            <a key={v.label} href={href(v.route)} aria-current={v.match.includes(route.name) ? "page" : undefined}>
              {v.label}
            </a>
          ))}
        </nav>
        <form
          className="search"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            const q = new FormData(e.currentTarget).get("q")?.toString().trim();
            if (q) location.hash = href({ name: "search", q });
          }}
        >
          <label>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              name="q"
              aria-label="Rechercher"
              placeholder="Une date, un lieu, un tag, un dossier…"
              defaultValue={route.name === "search" ? route.q : ""}
              key={route.name === "search" ? route.q : ""}
            />
          </label>
        </form>
      </header>

      {route.name === "atelier" ? (
        <Lots />
      ) : route.name === "atelier-lot" ? (
        <Check key={route.id} id={route.id} n={route.n} />
      ) : route.name === "atelier-sense" ? (
        <Orientation key={route.id} id={route.id} n={route.n} />
      ) : route.name === "atelier-edit" ? (
        <Verify key={route.id} id={route.id} n={route.n} />
      ) : route.name === "atelier-group" ? (
        <Regroup />
      ) : route.name === "atelier-review" ? (
        <GroupReview key={route.id} id={route.id} />
      ) : route.name === "atelier-export" ? (
        <Export key={route.group ?? "all"} group={route.group} onDone={changed} />
      ) : route.name === "timeline" ? (
        <Timeline year={route.year} month={route.month} filter={route.filter} version={version} />
      ) : route.name === "albums" ? (
        <Albums edit={route.edit} version={version} onChanged={changed} />
      ) : route.name === "folders" || route.name === "folder" ? (
        <Folders id={route.name === "folder" ? route.id : undefined} version={version} />
      ) : (
        <div className="body">
          <Sidebar route={route} summary={summary} scan={scan} onScan={startScan} />
          <main className="page">
            {error && <p className="error">{error}</p>}
            <Page route={route} version={version} onScan={startScan} />
          </main>
        </div>
      )}
    </div>
    </ViewerProvider>
  );
}

function Page({ route, version, onScan }: { route: Route; version: number; onScan: () => void }) {
  switch (route.name) {
    case "years":
      return <YearsView version={version} onScan={onScan} />;
    case "year":
      return <YearView year={route.year} version={version} />;
    case "undated":
      return (
        <>
          <div className="page-head">
            <div>
              <div className="crumb">Bibliothèque</div>
              <h1>Date à préciser</h1>
              <div className="sub">Photos sans date ni dans les métadonnées ni dans le chemin. La modification par lot arrive avec homelab#400.</div>
            </div>
          </div>
          <PhotoGrid filter={{ undated: true }} version={version} />
        </>
      );
    case "search":
      return <SearchPage q={route.q} version={version} />;
    case "tag":
      return <TagPage id={route.id} version={version} />;
    case "album":
      return <AlbumPage id={route.id} version={version} />;
    default:
      return null;
  }
}

function Sidebar({ route, summary, scan, onScan }: { route: Route; summary: Summary | null; scan: ScanStatus | null; onScan: () => void }) {
  const running = scan?.running ?? false;
  const st = scan?.stats;
  return (
    <aside className="side" aria-label="Bibliothèque">
      <div className="side-list">
        <h2>Bibliothèque</h2>
        <a className="side-item" href={href({ name: "years" })} aria-current={route.name === "years" || route.name === "year" ? "page" : undefined}>
          <span>Toutes les photos</span>
          <span className="n">{summary ? fmt(summary.total) : "…"}</span>
        </a>
        <div className="side-item">
          <span>Favoris</span>
          <span className="n">{summary ? fmt(summary.favorites) : "…"}</span>
        </div>
        <a className="side-item accent" href={href({ name: "undated" })} aria-current={route.name === "undated" ? "page" : undefined}>
          <span>Date à préciser</span>
          <span className="n">{summary ? fmt(summary.no_date) : "…"}</span>
        </a>
      </div>
      <div className="side-list">
        <h2>Albums</h2>
        {summary?.albums.length ? (
          summary.albums.slice(0, 6).map((a) => (
            <a key={a.id} className="side-item" href={href({ name: "album", id: a.id })} aria-current={route.name === "album" && route.id === a.id ? "page" : undefined}>
              {a.name}
            </a>
          ))
        ) : (
          <div className="side-note">Aucun album pour l'instant.</div>
        )}
        <a className="side-item accent" href={href({ name: "albums" })}>
          Voir les albums
        </a>
      </div>
      <div className="side-foot">
        {running && st ? (
          <span role="status">
            Indexation : {fmt(st.seen)} vues, {fmt(st.added + st.updated)} lues, {fmt(st.thumbs)} miniatures…
          </span>
        ) : running ? (
          <span role="status">Indexation en cours…</span>
        ) : st ? (
          <span role="status">
            Dernier scan : {photos(st.seen).toLowerCase()}
            {st.added + st.updated + st.removed > 0 && `, ${fmt(st.added)} ajoutées, ${fmt(st.updated)} mises à jour, ${fmt(st.removed)} retirées`}
            {st.errors.length > 0 && `, ${st.errors.length} erreur(s)`}
          </span>
        ) : scan?.error ? (
          <span className="error">{scan.error}</span>
        ) : null}
        <button className="btn small" onClick={onScan} disabled={running}>
          Mettre à jour l'index
        </button>
      </div>
    </aside>
  );
}
