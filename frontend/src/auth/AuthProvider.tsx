import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { auth, type AuthStatus, type Me } from "./api";
import { Accounts } from "./Accounts";
import { PASSWORD_CHANGE, UNAUTHORIZED } from "./http";
import { Login } from "./Login";
import { PasswordForm } from "./PasswordForm";
import "./auth.css";

interface Ctx {
  user: Me;
  /** Peut modifier la bibliothèque (admin). Le serveur vérifie chaque requête : l'interface ne fait que masquer. */
  canEdit: boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<Ctx | null>(null);

export function useAuth(): Ctx {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth hors de AuthGate");
  return c;
}

/** Droit de modifier, y compris hors de `AuthGate` (galerie ouverte par un lien secret) : alors non. */
export function useCanEdit(): boolean {
  return useContext(AuthContext)?.canEdit ?? false;
}

type Phase = { name: "loading" } | { name: "out"; status: AuthStatus | null } | { name: "in"; user: Me };

/** Porte de l'application : connexion, mot de passe temporaire à remplacer, puis l'application selon le profil. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>({ name: "loading" });

  const refresh = useCallback(async () => {
    try {
      const s = await auth.status();
      setPhase(s.authenticated && s.user ? { name: "in", user: s.user } : { name: "out", status: s });
    } catch {
      setPhase({ name: "out", status: null });
    }
  }, []);

  useEffect(() => {
    void refresh();
    const out = () => setPhase((p) => (p.name === "in" ? { name: "out", status: null } : p));
    const pwd = () => void refresh();
    addEventListener(UNAUTHORIZED, out);
    addEventListener(PASSWORD_CHANGE, pwd);
    return () => {
      removeEventListener(UNAUTHORIZED, out);
      removeEventListener(PASSWORD_CHANGE, pwd);
    };
  }, [refresh]);

  const logout = useCallback(async () => {
    await auth.logout().catch(() => undefined);
    location.hash = "";
    await refresh();
  }, [refresh]);

  const value = useMemo<Ctx | null>(
    () => (phase.name === "in" ? { user: phase.user, canEdit: phase.user.profile === "admin", logout } : null),
    [phase, logout],
  );

  if (phase.name === "loading") return <div className="auth-screen" role="status">Chargement…</div>;
  if (phase.name === "out") return <Login status={phase.status} onLogin={refresh} />;
  const user = phase.user;
  return (
    <AuthContext.Provider value={value}>
      {user.must_change_password ? (
        <Simple title="Choisissez votre mot de passe" onLogout={logout}>
          <p className="sub">Vous êtes connecté avec un mot de passe temporaire : choisissez le vôtre avant de continuer.</p>
          <PasswordForm forced onDone={refresh} />
        </Simple>
      ) : user.profile === "superadmin" ? (
        <Simple title="Comptes" onLogout={logout} wide>
          <p className="sub">
            Compte du premier démarrage : il ne gère que les comptes. Créez un compte administrateur, connectez-vous avec, puis ce
            mot de passe à usage unique n'est plus valable.
          </p>
          <Accounts />
        </Simple>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}

/** Écran réduit (sans la navigation de l'application) : mot de passe temporaire, superadmin. */
function Simple({ title, onLogout, wide, children }: { title: string; onLogout: () => void; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
            <circle cx="12" cy="12" r="3" fill="var(--accent)" />
          </svg>
          Galadriel
        </span>
        <span style={{ flex: 1 }} />
        <button className="btn" onClick={onLogout}>Déconnexion</button>
      </header>
      <main className={`page auth-page ${wide ? "wide" : ""}`}>
        <div className="page-head">
          <div>
            <h1>{title}</h1>
          </div>
        </div>
        {children}
      </main>
    </div>
  );
}
