/** Galerie d'un partage pour un compte connecté (destinataire nommé, ou aperçu du propriétaire). */
import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { SHARE_UNAUTHORIZED, UNAUTHORIZED } from "../auth/http";
import { shares, type PublicShare } from "../shares/api";
import { Gallery } from "./Gallery";
import "../auth/auth.css";

export function NamedGallery({ id }: { id: string }) {
  const { user, logout } = useAuth();
  const [info, setInfo] = useState<PublicShare | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    shares.info(id).then(setInfo).catch(() => setFailed(true));
  }, [id]);

  // ici, un 401 veut dire que la session est finie : retour à la connexion
  useEffect(() => {
    const out = () => window.dispatchEvent(new Event(UNAUTHORIZED));
    addEventListener(SHARE_UNAUTHORIZED, out);
    return () => removeEventListener(SHARE_UNAUTHORIZED, out);
  }, []);

  if (info) return <Gallery info={info} base={`#/galerie/${id}`} account={{ name: user.name || user.username, logout }} />;
  if (!failed) return <div className="auth-screen" role="status">Ouverture du partage…</div>;
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>Partage indisponible</h1>
        <p className="sub">Il n'existe pas, ne vous est pas ouvert, ou n'est plus actif.</p>
        <a className="btn primary" href="#/mes-partages">Partagés avec moi</a>
      </div>
    </div>
  );
}
