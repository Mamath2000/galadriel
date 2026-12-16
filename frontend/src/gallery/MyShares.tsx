/** « Partagés avec moi » : les partages actifs ouverts au compte connecté, de sa photothèque et des autres (homelab#461). */
import { useEffect, useState } from "react";
import { photos, sharedClient } from "../library/api";
import { Tile } from "../library/Tile";
import { href } from "../router";
import { shares, type MineShare } from "../shares/api";
import { day } from "./Gallery";
import "./gallery.css";

export function MyShares() {
  const [items, setItems] = useState<MineShare[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    shares.mine().then(setItems).catch((e) => setError((e as Error).message));
  }, []);
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="crumb">Consultation</div>
          <h1>Partagés avec moi</h1>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {items?.length === 0 && <div className="notice">Aucun partage actif ne vous est ouvert pour l'instant.</div>}
      <div className="mine-shares">
        {items?.map((s) => (
          <a className="mine-share" key={s.id} href={href({ name: "shared", id: s.id })}>
            <Tile src={s.cover ? sharedClient(s.id).thumb(s.cover) : undefined} />
            <div className="mine-meta">
              <strong>{s.name}</strong>
              {s.description && <p>{s.description}</p>}
              {s.instance && <span className="mine-from">De la photothèque « {s.instance} »{s.by ? `, par ${s.by}` : ""}</span>}
              <span>
                {photos(s.photos)}
                {s.expires_on && ` · jusqu'au ${day(s.expires_on)}`}
              </span>
            </div>
          </a>
        ))}
      </div>
    </main>
  );
}
