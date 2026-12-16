import { useEffect, useState } from "react";
import { auth, authMessage, type LinkInfo } from "./api";
import "./auth.css";
import { Brand } from "./Brand";

/** Jeton d'un lien reçu par e-mail (`#/activation/<jeton>`) : après le `#`, il n'est jamais envoyé dans une adresse. */
export function activationToken(hash: string): string | null {
  return /^#\/activation\/([A-Za-z0-9_-]+)$/.exec(hash)?.[1] ?? null;
}

const ROLE = { admin: "propriétaire", viewer: "lecteur" } as const;

/** Activer un compte invité, ou choisir un nouveau mot de passe (maquette 18, homelab#469). */
export function Activation({ token }: { token: string }) {
  const [info, setInfo] = useState<LinkInfo | null>(null);
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [dead, setDead] = useState<string | null>(null); // lien refusé
  const [error, setError] = useState<string | null>(null);
  const mismatch = again !== "" && again !== next;

  useEffect(() => {
    auth.linkInfo(token).then(setInfo).catch((e) => setDead(authMessage(e)));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.useLink(token, next);
      // connecté ; le lien, qui ne sert plus, ne reste pas dans l'historique
      location.replace("#/");
    } catch (err) {
      setError(authMessage(err));
      setBusy(false);
    }
  };

  if (!info && !dead) return <div className="auth-screen" role="status">Chargement…</div>;
  if (!info)
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-brand"><Brand size={26} /></div>
          <h1>Lien inutilisable</h1>
          <p className="error" role="alert">{dead}</p>
          <p className="hint">Redemandez un lien avec « Mot de passe oublié », sur la page de connexion.</p>
          <a className="btn primary wide" href="#/">Aller à la connexion</a>
        </div>
      </div>
    );
  const first = !info.activated;
  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand"><Brand size={26} /></div>
        <h1>{first ? `Bienvenue${info.name ? `, ${info.name}` : ""}` : "Nouveau mot de passe"}</h1>
        {first && (
          <p className="hint">
            Vous êtes <strong>{ROLE[info.profile]}</strong> de la photothèque <strong>{info.instance}</strong>.
          </p>
        )}
        <label>
          Identifiant de connexion
          <input value={info.username} readOnly autoComplete="username" />
        </label>
        <label>
          Mot de passe
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" autoFocus required />
          <span className="hint">12 caractères au moins, différent de l'identifiant et d'un mot de passe connu.</span>
        </label>
        <label>
          Confirmation
          <input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
          {mismatch && <span className="error">Les deux mots de passe diffèrent.</span>}
        </label>
        {first && info.profile === "admin" && (
          <p className="notice">
            Instance non chiffrée pour l'instant : l'administrateur du serveur peut techniquement accéder aux fichiers.
          </p>
        )}
        {!first && <p className="hint">Toutes vos sessions ouvertes seront fermées.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary wide" type="submit" disabled={busy || !next || next !== again}>
          {first ? "Activer mon compte" : "Changer le mot de passe"}
        </button>
      </form>
    </div>
  );
}
