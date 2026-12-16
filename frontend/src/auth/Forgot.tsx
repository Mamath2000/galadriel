import { useState } from "react";
import { auth, authMessage } from "./api";
import { Brand } from "./Brand";

/** Mot de passe oublié : même réponse que l'adresse soit connue ou non (maquette 18, homelab#469). */
export function Forgot({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.forgot(email);
      setSent(true);
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand"><Brand size={26} /></div>
        <h1>Mot de passe oublié</h1>
        {sent ? (
          <p className="auth-done" role="status">
            Si un compte correspond à cette adresse, un e-mail va partir. Son lien est valable 1 heure. Pensez à regarder dans
            les indésirables.
          </p>
        ) : (
          <>
            <p className="hint">Indiquez l'e-mail de votre compte. Vous recevrez un lien pour choisir un nouveau mot de passe.</p>
            <label>
              E-mail
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" autoFocus required />
            </label>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary wide" type="submit" disabled={busy || !email}>{busy ? "Envoi…" : "Envoyer le lien"}</button>
          </>
        )}
        <button className="auth-link" type="button" onClick={onBack}>Retour à la connexion</button>
      </form>
    </div>
  );
}
