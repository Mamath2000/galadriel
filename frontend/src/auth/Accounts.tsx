import { Fragment, useCallback, useEffect, useState } from "react";
import { auth, authMessage, type Me, type Profile } from "./api";
import { useAuth } from "./AuthProvider";
import { ScopeEditor } from "./ScopeEditor";

const PROFILE_LABEL: Record<Profile, string> = { admin: "Administrateur", viewer: "Lecteur" };
const when = (iso: string | null) => (iso ? new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "Jamais");

/** Mot de passe temporaire, affiché une seule fois. */
function Temp({ username, password, onClose }: { username: string; password: string; onClose: () => void }) {
  const [copied, setCopied] = useState<"ok" | "failed" | null>(null);
  // Nouveau mot de passe (autre réinitialisation) : le bouton redevient « Copier ».
  useEffect(() => setCopied(null), [username, password]);
  const copy = async () => {
    try {
      // navigator.clipboard n'existe qu'en contexte sécurisé (https, localhost) : repli sur execCommand en http.
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(password);
      } else {
        const area = document.createElement("textarea");
        area.value = password;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        if (!ok) throw new Error("copy refused");
      }
      setCopied("ok");
    } catch {
      setCopied("failed"); // le mot de passe reste affiché, à recopier
    }
  };
  return (
    <div className="temp-pw" role="status">
      <div>
        Mot de passe temporaire de <strong>{username}</strong> :
        <code>{password}</code>
      </div>
      <div className="hint">Il n'est affiché qu'une seule fois. À la première connexion, l'utilisateur doit en choisir un nouveau.</div>
      <div className="row">
        <button className="btn small" onClick={copy}>{copied === "ok" ? "Copié" : copied === "failed" ? "Copie impossible : à recopier" : "Copier"}</button>
        <button className="btn small" onClick={onClose}>Fermer</button>
      </div>
    </div>
  );
}

/** Page Administration › Comptes : les comptes de cette instance (admin). */
export function Accounts() {
  const me = useAuth().user;
  const [users, setUsers] = useState<Me[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [scoping, setScoping] = useState<number | null>(null); // compte dont on règle le périmètre
  const [confirm, setConfirm] = useState<{ id: number; what: "delete" | "reset" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    auth.users.list().then(setUsers).catch((e) => setError(authMessage(e)));
  }, []);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(authMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="accounts">
      {error && <p className="error" role="alert">{error}</p>}
      {temp && <Temp {...temp} onClose={() => setTemp(null)} />}
      <NewUser busy={busy} onCreate={(body) => run(async () => {
        const r = await auth.users.create(body);
        setTemp({ username: r.user.username, password: r.temporary_password });
      })} />
      <table className="acc-table">
        <thead>
          <tr>
            <th>Compte</th>
            <th>Profil</th>
            <th>Dernière connexion</th>
            <th>Mot de passe</th>
            <th><span className="sr">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {users?.map((u) =>
            editing === u.id ? (
              <EditRow key={u.id} user={u} busy={busy} onCancel={() => setEditing(null)} onSave={(body) => run(async () => {
                await auth.users.update(u.id, body);
                setEditing(null);
              })} />
            ) : (
              <Fragment key={u.id}>
              <tr>
                <td>
                  <div className="who">{u.name || u.username}</div>
                  {u.name && <div className="hint">{u.username}</div>}
                  {u.email && <div className="hint">{u.email}</div>}
                </td>
                <td><span className={`acc-badge is-${u.profile}`}>{PROFILE_LABEL[u.profile]}</span></td>
                <td>{when(u.last_login_at)}</td>
                <td>{u.must_change_password ? <span className="acc-badge is-warn">Temporaire</span> : "Défini"}</td>
                <td className="acts">
                  {confirm?.id === u.id ? (
                    <>
                      <span className="hint">{confirm.what === "delete" ? "Supprimer ce compte ?" : "Nouveau mot de passe temporaire ?"}</span>
                      <button className="btn small danger" disabled={busy} onClick={() => run(async () => {
                        if (confirm.what === "delete") await auth.users.remove(u.id);
                        else setTemp({ username: u.username, password: (await auth.users.resetPassword(u.id)).temporary_password });
                        setConfirm(null);
                      })}>Oui</button>
                      <button className="btn small" onClick={() => setConfirm(null)}>Non</button>
                    </>
                  ) : (
                    <>
                      {u.profile === "viewer" && <button className="btn small" onClick={() => setScoping(scoping === u.id ? null : u.id)}>Périmètre</button>}
                      <button className="btn small" onClick={() => setEditing(u.id)}>Modifier</button>
                      <button className="btn small" onClick={() => setConfirm({ id: u.id, what: "reset" })}>Réinitialiser</button>
                      {u.id !== me.id && <button className="btn small danger" onClick={() => setConfirm({ id: u.id, what: "delete" })}>Supprimer</button>}
                    </>
                  )}
                </td>
              </tr>
              {scoping === u.id && (
                <tr><td colSpan={5}><ScopeEditor user={u} onClose={() => setScoping(null)} onSaved={() => {}} /></td></tr>
              )}
              </Fragment>
            ),
          )}
          {users && users.length === 0 && (
            <tr><td colSpan={5} className="hint">Aucun compte : créez le premier administrateur ci-dessus.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function NewUser({ busy, onCreate }: { busy: boolean; onCreate: (b: { username: string; name?: string; email?: string; profile: Profile }) => void }) {
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [profile, setProfile] = useState<Profile>("viewer");
  return (
    <form
      className="acc-new"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate({ username, name: name || undefined, email: email || undefined, profile });
        setUsername("");
        setName("");
        setEmail("");
      }}
    >
      <label>Identifiant<input value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" required /></label>
      <label>Nom<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Facultatif" /></label>
      <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Facultatif" autoCapitalize="none" /></label>
      <label>
        Profil
        <select className="select" aria-label="Profil" value={profile} onChange={(e) => setProfile(e.target.value as Profile)}>
          <option value="viewer">Lecteur : consulte ce qui lui est ouvert</option>
          <option value="admin">Administrateur : tout</option>
        </select>
      </label>
      <button className="btn primary" type="submit" disabled={busy || !username}>Créer le compte</button>
    </form>
  );
}

function EditRow({ user, busy, onSave, onCancel }: { user: Me; busy: boolean; onSave: (b: { username: string; name: string; email: string; profile: Profile }) => void; onCancel: () => void }) {
  const [username, setUsername] = useState(user.username);
  const [name, setName] = useState(user.name ?? "");
  const [email, setEmail] = useState(user.email ?? "");
  const [profile, setProfile] = useState<Profile>(user.profile);
  return (
    <tr className="editing">
      <td>
        <input aria-label="Identifiant" value={username} onChange={(e) => setUsername(e.target.value)} autoCapitalize="none" />
        <input aria-label="Nom" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" />
        <input aria-label="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="E-mail" autoCapitalize="none" />
      </td>
      <td>
        <select className="select" aria-label="Profil" value={profile} onChange={(e) => setProfile(e.target.value as Profile)}>
          <option value="viewer">Lecteur</option>
          <option value="admin">Administrateur</option>
        </select>
        {profile !== user.profile && <div className="hint">Changer de profil déconnecte ce compte.</div>}
      </td>
      <td colSpan={2} />
      <td className="acts">
        <button className="btn small primary" disabled={busy} onClick={() => onSave({ username, name, email, profile })}>Enregistrer</button>
        <button className="btn small" onClick={onCancel}>Annuler</button>
      </td>
    </tr>
  );
}
