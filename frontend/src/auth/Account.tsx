import { useCallback, useEffect, useState } from "react";
import { auth, authMessage, type SessionInfo } from "./api";
import { useAuth } from "./AuthProvider";
import { PasswordForm } from "./PasswordForm";

const PROFILE = { admin: "Administrateur", viewer: "Lecteur", manager: "Gestionnaire de la console" } as const;
const when = (iso: string) => new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Mon compte : identité, mot de passe, sessions ouvertes. */
export function Account() {
  const { user, logout } = useAuth();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    auth.sessions().then(setSessions).catch((e) => setError(authMessage(e)));
  }, []);
  useEffect(load, [load]);

  const close = async (s: SessionInfo) => {
    try {
      await auth.closeSession(s.id);
      if (s.current) await logout();
      else load();
    } catch (e) {
      setError(authMessage(e));
    }
  };

  return (
    <div className="account">
      <div className="page-head">
        <div>
          <div className="crumb">Mon compte</div>
          <h1>{user.name || user.username}</h1>
          <div className="sub">
            {user.username} · {PROFILE[user.profile]}
          </div>
        </div>
        <button className="btn" onClick={logout}>Déconnexion</button>
      </div>
      <section className="acc-block">
        <h2>Mot de passe</h2>
        <PasswordForm onDone={load} />
      </section>
      <section className="acc-block">
        <h2>Sessions ouvertes</h2>
        {error && <p className="error" role="alert">{error}</p>}
        <ul className="sessions">
          {sessions?.map((s) => (
            <li key={s.id}>
              <div>
                <strong>{s.current ? "Cette session" : "Autre navigateur"}</strong>
                <div className="hint">
                  {s.user_agent?.slice(0, 80) || "Navigateur inconnu"} · {s.ip || "adresse inconnue"}
                </div>
                <div className="hint">Ouverte le {when(s.created_at)} · dernière utilisation {when(s.last_seen_at)}</div>
              </div>
              <button className="btn small" onClick={() => close(s)}>{s.current ? "Se déconnecter" : "Fermer"}</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
