import { useState } from "react";
import { authMessage, coded, type Me } from "../auth/api";
import { Brand } from "../auth/Brand";
import { json } from "../library/api";

/** Premier démarrage : la console n'a aucun gestionnaire, on le crée ici et il est aussitôt connecté. */
export function Setup({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = again !== "" && again !== password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await coded<Me>("/api/auth/setup", json("POST", { username, name: name || null, password }));
      onDone();
    } catch (err) {
      setError(authMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <Brand badge="Console" size={26} />
        </div>
        <h1>Créer le gestionnaire</h1>
        <p className="notice">
          Premier démarrage. Ce compte gère le serveur et ses instances ; il est distinct des comptes des photothèques.
        </p>
        <label>
          Identifiant
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" autoFocus required />
        </label>
        <label>
          Nom (facultatif)
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />
        </label>
        <label>
          Mot de passe
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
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
        <button className="btn primary wide" type="submit" disabled={busy || !username || !password || password !== again}>
          {busy ? "Création…" : "Créer le gestionnaire"}
        </button>
      </form>
    </div>
  );
}
