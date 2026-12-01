import { useState } from "react";
import { auth, authMessage, type AuthStatus } from "./api";

export function Login({ status, onLogin }: { status: AuthStatus | null; onLogin: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // un cookie « Secure » est refusé par le navigateur en http : la connexion réussirait sans jamais tenir
  const insecure = !!status?.cookie_secure && location.protocol === "http:";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.login(username, password);
      onLogin();
    } catch (err) {
      setError(authMessage(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
            <circle cx="12" cy="12" r="3" fill="var(--accent)" />
          </svg>
          Galadriel
        </div>
        <h1>Connexion</h1>
        {status?.no_accounts && (
          <p className="notice">
            Premier démarrage : aucun compte n'existe. Connectez-vous avec <strong>superadmin</strong> et le mot de passe affiché une
            fois dans les journaux du serveur (<code>docker compose logs galadriel</code>), puis créez les comptes.
          </p>
        )}
        {insecure && (
          <p className="error" role="alert">
            Cette adresse est en http alors que le cookie de connexion est réservé au https : la connexion ne tiendra pas.
          </p>
        )}
        <label>
          Identifiant
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
        </label>
        <label>
          Mot de passe
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary wide" type="submit" disabled={busy || !username || !password}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
      </form>
    </div>
  );
}
