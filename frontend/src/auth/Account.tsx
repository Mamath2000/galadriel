import { useCallback, useEffect, useState } from "react";
import { auth, authMessage, ROLE_LABEL, type SessionInfo } from "./api";
import { useAuth } from "./AuthProvider";
import { PasswordForm } from "./PasswordForm";

const when = (iso: string) => new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Mon compte : identité, mot de passe, sessions ouvertes. */
export function Account() {
  const { user, logout } = useAuth();
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notify, setNotify] = useState(user.notify_inbox ?? true);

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

  const toggleNotify = async (inbox: boolean) => {
    setNotify(inbox);
    try {
      await auth.notifications(inbox);
    } catch (e) {
      setNotify(!inbox);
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
            {user.username} · {ROLE_LABEL[user.profile]}
          </div>
        </div>
        <button className="btn" onClick={logout}>Déconnexion</button>
      </div>
      <section className="acc-block">
        <h2>Mot de passe</h2>
        <PasswordForm onDone={load} />
      </section>
      {user.profile === "owner" && (
        <section className="acc-block">
          <h2>E-mails</h2>
          <label className="check">
            <input type="checkbox" checked={notify} onChange={(e) => void toggleNotify(e.target.checked)} />
            Me prévenir, une fois par jour, quand de nouvelles photos attendent dans la boîte d'arrivée
          </label>
          {!user.email && <p className="hint">Aucune adresse e-mail sur ce compte : aucun e-mail ne peut partir.</p>}
        </section>
      )}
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
