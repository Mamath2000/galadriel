import { useState } from "react";
import { authMessage } from "../auth/api";
import { hosting, type Created } from "./api";
import { slug } from "../format";

/** Création d'une instance et de son propriétaire, invité par e-mail si l'envoi est réglé et qu'il a une adresse ; sinon
 * le gestionnaire lui transmet un mot de passe temporaire. */
export function InstanceForm({ mail, onCreated, onClose }: { mail: boolean; onCreated: (c: Created) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [id, setId] = useState<string | null>(null); // null : proposé d'après le nom
  const [ownerName, setOwnerName] = useState("");
  const [owner, setOwner] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ident = id ?? slug(name);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await hosting.create({ id: ident, name, owner, owner_name: ownerName || undefined, email: email || undefined }));
    } catch (err) {
      setError(authMessage(err));
      setBusy(false);
    }
  };

  return (
    <aside className="cs-panel cs-form" aria-label="Nouvelle instance">
      <form className="auth-form" onSubmit={submit}>
        <h2>Nouvelle instance</h2>
        <label>
          Nom de l'instance
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Famille Martin" maxLength={120} autoFocus required />
        </label>
        <label>
          Identifiant
          <input value={ident} onChange={(e) => setId(e.target.value)} pattern="[a-z0-9][a-z0-9\-]{0,30}[a-z0-9]"
            title="2 à 32 caractères : minuscules, chiffres et tirets" autoCapitalize="none" spellCheck={false} required />
          <span className="hint">Nom du dossier sur le serveur (instances/{ident || "…"}/). Il ne pourra plus changer.</span>
        </label>
        <h3>Propriétaire</h3>
        <div className="cs-pair">
          <label>
            Nom
            <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Facultatif" maxLength={120} />
          </label>
          <label>
            Identifiant de connexion
            <input value={owner} onChange={(e) => setOwner(e.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} required />
          </label>
        </div>
        <label>
          E-mail
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={mail ? "Pour l'inviter" : "Facultatif"} />
        </label>
        <p className="notice cs-note">
          {mail && email
            ? "Un e-mail invitera le propriétaire à choisir son mot de passe. "
            : "Un mot de passe temporaire s'affichera une seule fois, à transmettre au propriétaire. "}
          L'instance n'est pas chiffrée : le
          gestionnaire du serveur peut techniquement accéder à ses fichiers, le propriétaire doit le savoir.
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="cs-foot">
          <button className="btn" type="button" onClick={onClose}>Annuler</button>
          <button className="btn primary" type="submit" disabled={busy || !name.trim() || !ident || !owner}>{busy ? "Création…" : "Créer l'instance"}</button>
        </div>
      </form>
    </aside>
  );
}
