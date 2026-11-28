import { useState } from "react";
import { library } from "./api";

/** Case de mosaïque : miniature chargée à la demande, fond neutre si absente (pas encore générée, erreur). */
export function Tile({ uid, size = 320, children }: { uid?: string; size?: 320 | 1280; children?: React.ReactNode }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="tile">
      {uid && !failed && (
        <img src={library.thumb(uid, size)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      )}
      {children}
    </div>
  );
}
