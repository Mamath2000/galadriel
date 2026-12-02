import { useEffect, useState } from "react";
import { fmt, MONTHS, photos, type YearInfo } from "./api";
import { useSource } from "./source";
import { Tile } from "./Tile";

function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    load()
      .then((d) => live && setData(d))
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

const Chevron = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M15 6l-6 6 6 6" />
  </svg>
);

/** Écran 1 : décennies puis années (mosaïque de 4 photos, nombre de photos, frise des 12 mois). */
export function YearsView({ version, onScan }: { version: number; onScan?: () => void }) {
  const { client, share } = useSource();
  const { data: years, error } = useLoad(() => client.years(), [version, client]);
  if (error) return <p className="error">{error}</p>;
  if (!years) return null;

  const total = years.reduce((a, y) => a + y.count, 0);
  const decades = new Map<number, YearInfo[]>();
  for (const y of years) {
    const d = y.year - (y.year % 10);
    decades.set(d, [...(decades.get(d) ?? []), y]);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">{share ? "Partage" : "Explorer"}</div>
          <h1>{share ? "Par année" : "Toute la bibliothèque"}</h1>
          <div className="sub">
            {photos(total)} sur {years.length} année{years.length > 1 ? "s" : ""}
          </div>
        </div>
        <div className="hint">Choisissez une année pour voir ses mois. La petite frise sous chaque année montre les mois les plus remplis.</div>
      </div>
      {years.length === 0 ? (
        <div className="notice">
          {share ? "Aucune photo datée dans ce partage." : "Aucune photo datée dans l'index."}{" "}
          {onScan && <button className="btn small" onClick={onScan}>Indexer la bibliothèque</button>}
        </div>
      ) : (
        <div className="decades">
          {[...decades].map(([decade, ys]) => (
            <section className="decade" key={decade} aria-label={`Années ${decade}`}>
              <div className="decade-label">{decade}s</div>
              <div className="decade-years">
                {ys.map((y) => (
                  <YearCard key={y.year} y={y} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

function YearCard({ y }: { y: YearInfo }) {
  const { links } = useSource();
  const max = Math.max(1, ...y.months);
  const cover = [0, 1, 2, 3].map((i) => y.cover[i]);
  return (
    <a
      className="card"
      href={links.year(y.year)}
      aria-label={`Année ${y.year}, ${photos(y.count)}`}
      style={{ "--col": (y.year % 10) + 1 } as React.CSSProperties}
    >
      <div className="year-cover">
        {cover.map((uid, i) => (
          <Tile key={i} uid={uid} />
        ))}
      </div>
      <div className="year-meta">
        <div className="row">
          <span className="y">{y.year}</span>
          <span className="n">{fmt(y.count)}</span>
        </div>
        <div className="bars" aria-hidden="true">
          {y.months.map((n, m) => (
            <span key={m} className={n ? "" : "zero"} style={{ height: n ? 2 + Math.round((n / max) * 10) : 2 }} />
          ))}
        </div>
      </div>
    </a>
  );
}

/** Écran 2 : les 12 mois d'une année ; les mois vides en pointillés. */
export function YearView({ year, version }: { year: number; version: number }) {
  const { client, share } = useSource();
  const { data, error } = useLoad(() => client.year(year), [year, version, client]);
  if (error) {
    return (
      <>
        <Back />
        <p className="error">{error}</p>
      </>
    );
  }
  if (!data) return null;
  const filled = data.months.filter((m) => m.count > 0).length;
  return (
    <>
      <div className="page-head">
        <div>
          <Back />
          <h1>{year}</h1>
          <div className="sub">
            {photos(data.count)} · {filled} mois avec photos
            {data.undated_month.count > 0 && ` · ${photos(data.undated_month.count)} datées de l'année seulement`}
          </div>
        </div>
        <div className="hint">{share ? "Choisissez un mois pour voir ses photos." : "Choisissez un mois pour ouvrir la chronologie à cet endroit."}</div>
      </div>
      <div className="months">
        {data.months.map((m) => (
          <MonthCard key={m.month} year={year} month={m.month} name={MONTHS[m.month - 1]} count={m.count} cover={m.cover} />
        ))}
        {data.undated_month.count > 0 && (
          <MonthCard year={year} month={0} name="Mois inconnu" count={data.undated_month.count} cover={data.undated_month.cover} />
        )}
      </div>
    </>
  );
}

function MonthCard(p: { year: number; month: number; name: string; count: number; cover: string[] }) {
  const { links } = useSource();
  const label = `${p.name} ${p.year}, ${photos(p.count).toLowerCase()}`;
  const body = (
    <>
      <div className={`month-cover ${p.count ? "" : "blank"}`}>
        {p.cover.map((uid) => (
          <Tile key={uid} uid={uid} />
        ))}
      </div>
      <div className="month-meta">
        <span className="m">{p.name}</span>
        <span className="n">{photos(p.count)}</span>
      </div>
    </>
  );
  if (!p.count) {
    return (
      <div className="card empty" aria-label={label}>
        {body}
      </div>
    );
  }
  return (
    <a className="card" href={links.month(p.year, p.month)} aria-label={label}>
      {body}
    </a>
  );
}

function Back() {
  const { links } = useSource();
  return (
    <div className="crumb">
      <a className="btn small" href={links.years()}>
        <Chevron />
        Toutes les années
      </a>
    </div>
  );
}


