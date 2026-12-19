import { useEffect, useRef, useState } from "react";
import { atelier, type AtelierPhoto, type ExifSection, type PhotoExifData } from "./api";

/** Toutes les données EXIF d'une photo, en lecture seule (homelab#489) : l'essentiel mis en forme, puis tout le reste,
 * replié. Échap ou un clic à côté ferment ; l'écran dessous coupe ses raccourcis tant qu'elle est ouverte. */
export function ExifDialog({ photo, onClose }: { photo: AtelierPhoto; onClose: () => void }) {
  const [data, setData] = useState<PhotoExifData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    let live = true;
    atelier.exif(photo.id).then(
      (d) => live && setData(d),
      (e) => live && setError((e as Error).message),
    );
    return () => {
      live = false;
    };
  }, [photo.id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const rest = data?.others.reduce((n, s) => n + s.rows.length, 0) ?? 0;
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog at-exif" role="dialog" aria-modal="true" aria-labelledby="at-exif-title" aria-describedby="at-exif-sub">
        <div className="tp-head">
          <div>
            <h2 id="at-exif-title">Données EXIF</h2>
            <p className="dialog-sub" id="at-exif-sub">
              {data && `${data.file} · `}lecture seule, {photo.kind === "phone" ? "conservées" : "effacées"} à l'export
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Fermer" autoFocus onClick={onClose}>×</button>
        </div>
        {error && <p className="error">{error}</p>}
        {!data && !error && <p className="dialog-sub" role="status">Lecture…</p>}
        {data && (
          <div className="at-exif-body">
            <Sections list={data.sections} />
            {rest > 0 && (
              <details>
                <summary>Toutes les autres données <span className="at-meta">({rest})</span></summary>
                <Sections list={data.others} />
              </details>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const Sections = ({ list }: { list: ExifSection[] }) => (
  <div className="at-exif-cols">
    {list.map((s) => (
      <section key={s.title}>
        <h3>{s.title}</h3>
        {s.rows.length ? (
          <dl>
            {s.rows.map((r, i) => (
              <div key={i}>
                <dt>{r.name}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <span className="at-meta">Aucune donnée</span>
        )}
      </section>
    ))}
  </div>
);
