import { useCallback, useEffect, useRef, useState } from "react";
import ImportView from "./import/ImportView";
import { fmt, library, MONTHS, photos, type ScanStatus, type Summary } from "./library/api";
import { YearsView, YearView } from "./library/Explorer";
import { PhotoGrid } from "./library/PhotoGrid";
import { FolderPage, SearchPage, TagPage } from "./library/Results";
import { href, useRoute, type Route } from "./router";

const VIEWS: { label: string; route: Route; match: Route["name"][] }[] = [
  { label: "Explorer", route: { name: "years" }, match: ["years", "year"] },
  { label: "Chronologie", route: { name: "timeline" }, match: ["timeline"] },
  { label: "Dossiers", route: { name: "folders" }, match: ["folders", "folder"] },
  { label: "Albums", route: { name: "albums" }, match: ["albums"] },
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

  return (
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
        <a className="btn" href={href({ name: "import" })} aria-current={route.name === "import" ? "page" : undefined}>
          Importer
        </a>
      </header>

      {route.name === "import" ? (
        <ImportView />
      ) : (
        <div className="body">
          <Sidebar route={route} summary={summary} scan={scan} onScan={startScan} />
          <main className="page">
            {error && <p className="error">{error}</p>}
            <Page route={route} summary={summary} version={version} onScan={startScan} />
          </main>
        </div>
      )}
    </div>
  );
}

function Page({ route, summary, version, onScan }: { route: Route; summary: Summary | null; version: number; onScan: () => void }) {
  switch (route.name) {
    case "years":
      return <YearsView version={version} onScan={onScan} />;
    case "year":
      return <YearView year={route.year} version={version} />;
    case "timeline": {
      const year = route.year ?? summary?.last_year ?? undefined;
      if (year === undefined) return <Soon title="Chronologie" ticket="#396" />;
      const month = route.month;
      const title = month === undefined ? String(year) : month === 0 ? `${year}, mois inconnu` : `${MONTHS[month - 1]} ${year}`;
      return (
        <>
          <div className="page-head">
            <div>
              <div className="crumb">
                <a className="btn small" href={href({ name: "year", year })}>Les mois de {year}</a>
              </div>
              <h1>{title}</h1>
              <div className="sub">Aperçu en grille : la chronologie complète (regroupements, frise) arrive avec homelab#396.</div>
            </div>
          </div>
          <PhotoGrid filter={{ year, month }} version={version} />
        </>
      );
    }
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
    case "folder":
      return <FolderPage id={route.id} version={version} />;
    case "tag":
      return <TagPage id={route.id} version={version} />;
    case "folders":
      return <Soon title="Dossiers" ticket="#397" />;
    case "albums":
      return <Soon title="Albums" ticket="#399" />;
    default:
      return null;
  }
}

function Soon({ title, ticket }: { title: string; ticket: string }) {
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">Galadriel</div>
          <h1>{title}</h1>
        </div>
      </div>
      <div className="notice">Cet écran n'est pas encore construit (homelab{ticket}).</div>
    </>
  );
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
            <div key={a.id} className="side-item">
              {a.name}
            </div>
          ))
        ) : (
          <div className="side-note">Aucun album pour l'instant.</div>
        )}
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
