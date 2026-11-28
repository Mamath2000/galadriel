import { useState } from "react";
import { library } from "./api";

/** Case de mosaïque : miniature chargée à la demande, fond neutre si absente (pas encore générée, erreur).
 * Avec `onOpen`, un clic ouvre la photo (visionneuse). */
export function Tile({
  uid,
  size = 320,
  children,
  onOpen,
  label,
}: {
  uid?: string;
  size?: 320 | 1280;
  children?: React.ReactNode;
  onOpen?: () => void;
  label?: string;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="tile">
      {uid && !failed && (
        <img src={library.thumb(uid, size)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      )}
      {children}
      {onOpen && <button className="tile-open" aria-label={label ?? "Ouvrir la photo"} onClick={onOpen} />}
    </div>
  );
}
