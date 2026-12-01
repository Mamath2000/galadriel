/** Mini-carte de la position (maquette 13) : un cadre quadrillé et une épingle, avec les coordonnées et un lien vers
 * OpenStreetMap. Pas de fond de carte : aucune requête vers un service extérieur (la carte des lieux viendra plus tard). */
export function MiniMap(p: { lat: number | null; lon: number | null }) {
  const has = p.lat !== null && p.lon !== null;
  return (
    <div className={`pe-map${has ? "" : " empty"}`} role="img" aria-label={has ? `Position : ${p.lat}, ${p.lon}` : "Pas de position"}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="pin">
        <path d="M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6.5a2.5 2.5 0 010 5z" />
      </svg>
      {has ? (
        <a
          className="cap"
          href={`https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=14/${p.lat}/${p.lon}`}
          target="_blank"
          rel="noreferrer noopener"
        >
          {p.lat!.toFixed(4)}, {p.lon!.toFixed(4)} · OpenStreetMap
        </a>
      ) : (
        <span className="cap">Pas de position</span>
      )}
    </div>
  );
}
