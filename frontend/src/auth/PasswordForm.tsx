import { useState } from "react";
import { auth, authMessage } from "./api";

/** Changement de mot de passe : `forced` après un mot de passe temporaire (pas de mot de passe actuel à retaper). */
export function PasswordForm({ forced, onDone }: { forced?: boolean; onDone: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const mismatch = again !== "" && again !== next;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.changePassword(next, forced ? undefined : current);
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
      onDone();
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="auth-form" onSubmit={submit}>
      {!forced && (
        <label>
          Mot de passe actuel
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        </label>
      )}
      <label>
        Nouveau mot de passe
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
        <span className="hint">12 caractères au moins, différent de l'identifiant et d'un mot de passe connu.</span>
      </label>
      <label>
        Confirmation
        <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
        {mismatch && <span className="error">Les deux mots de passe diffèrent.</span>}
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {done && !forced && <p role="status">Mot de passe changé. Vos autres sessions sont fermées.</p>}
      <div>
        <button className="btn primary" type="submit" disabled={busy || !next || next !== again || (!forced && !current)}>
          Changer le mot de passe
        </button>
      </div>
    </form>
  );
}
