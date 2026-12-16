import { Fragment, useCallback, useEffect, useState } from "react";
import { auth, authMessage, type InstanceAccount, type Profile } from "./api";
import { useAuth } from "./AuthProvider";
import { ResetChoice } from "./ResetChoice";
import { ScopeEditor } from "./ScopeEditor";
import { TempPassword } from "./TempPassword";

const PROFILE_LABEL: Record<Profile, string> = { admin: "Administrateur", viewer: "Lecteur" };
const when = (iso: string | null) => (iso ? new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "Jamais");

/** Page Administration › Comptes : les comptes de cette instance (admin). */
export function Accounts() {
  const { user: me, mail } = useAuth();
  const [users, setUsers] = useState<InstanceAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [told, setTold] = useState<string | null>(null); // e-mail qui vient d'être demandé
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
    setTold(null);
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
      {temp && <TempPassword {...temp} onClose={() => setTemp(null)} />}
      {told && <p className="notice acc-told" role="status">{told}</p>}
      <NewUser busy={busy} mail={mail} onCreate={(body) => run(async () => {
        const r = await auth.users.create(body);
        if (r.temporary_password === null) {
          setTemp(null);
          setTold(`Invitation envoyée à ${r.user.email} : le compte ${r.user.username} s'ouvrira quand la personne aura choisi son mot de passe.`);
        } else setTemp({ username: r.user.username, password: r.temporary_password });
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
                <td>
                  {!u.activated ? <span className="acc-badge is-admin">Invitation en attente</span>
                    : u.must_change_password ? <span className="acc-badge is-warn">Temporaire</span> : "Défini"}
                </td>
                <td className="acts">
                  {confirm?.id === u.id && confirm.what === "reset" ? (
                    <ResetChoice account={u} mail={mail} busy={busy} onCancel={() => setConfirm(null)}
                      onLink={() => run(async () => {
                        await auth.users.sendLink(u.id);
                        setTold(`${u.activated ? "Lien" : "Nouvelle invitation"} envoyé${u.activated ? "" : "e"} à ${u.email}.`);
                        setConfirm(null);
                      })}
                      onTemporary={() => run(async () => {
                        setTemp({ username: u.username, password: (await auth.users.resetPassword(u.id)).temporary_password });
                        setConfirm(null);
                      })} />
                  ) : confirm?.id === u.id ? (
                    <>
                      <span className="hint">Supprimer ce compte ?</span>
                      <button className="btn small danger" disabled={busy} onClick={() => run(async () => {
                        await auth.users.remove(u.id);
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

function NewUser({ busy, mail, onCreate }: { busy: boolean; mail: boolean; onCreate: (b: { username: string; name?: string; email?: string; profile: Profile }) => void }) {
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
      <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={mail ? "Pour l'inviter" : "Facultatif"} autoCapitalize="none" /></label>
      <label>
        Profil
        <select className="select" aria-label="Profil" value={profile} onChange={(e) => setProfile(e.target.value as Profile)}>
          <option value="viewer">Lecteur : consulte ce qui lui est ouvert</option>
          <option value="admin">Administrateur : tout</option>
        </select>
      </label>
      <button className="btn primary" type="submit" disabled={busy || !username}>{mail && email ? "Inviter" : "Créer le compte"}</button>
    </form>
  );
}

function EditRow({ user, busy, onSave, onCancel }: { user: InstanceAccount; busy: boolean; onSave: (b: { username: string; name: string; email: string; profile: Profile }) => void; onCancel: () => void }) {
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
