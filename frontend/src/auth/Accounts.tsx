import { useCallback, useEffect, useState } from "react";
import { href } from "../router";
import { auth, AuthError, authMessage, ROLE_LABEL, type InstanceAccount, type Profile } from "./api";
import { useAuth } from "./AuthProvider";
import { ResetChoice } from "./ResetChoice";
import { TempPassword } from "./TempPassword";

const ROLES: { role: Profile; plural: string; what: string }[] = [
  { role: "reader", plural: "lecteurs", what: "Consulte toutes les photos, lance un diaporama." },
  { role: "operator", plural: "opérateurs", what: "En plus : importe des lots dans l'Atelier, date, tague, édite, range et supprime (corbeille)." },
  { role: "owner", plural: "propriétaires", what: "Tout, y compris les utilisateurs et les partages." },
];
const BADGE: Record<Profile, string> = { owner: "is-admin", operator: "is-operator", reader: "" };

/** « 1 propriétaire, 2 lecteurs ». */
function tally(users: InstanceAccount[]): string {
  return [...ROLES]
    .reverse()
    .map(({ role, plural }) => ({ n: users.filter((u) => u.profile === role).length, role, plural }))
    .filter((x) => x.n > 0)
    .map((x) => `${x.n} ${x.n > 1 ? x.plural : ROLE_LABEL[x.role].toLowerCase()}`)
    .join(", ");
}

/** Identifiant proposé d'après une adresse : `Anne.Martin@exemple.fr` donne `anne.martin`. */
const usernameOf = (email: string) => email.split("@")[0].trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
const when = (iso: string | null) => (iso ? new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "Jamais");

/** Réglages › Utilisateurs : les comptes de cette instance et leur rôle (propriétaire ; maquette 20, homelab#460). */
export function Accounts() {
  const { user: me, mail } = useAuth();
  const [users, setUsers] = useState<InstanceAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elsewhere, setElsewhere] = useState(false); // adresse d'une autre instance : proposer un partage
  const [temp, setTemp] = useState<{ username: string; password: string } | null>(null);
  const [told, setTold] = useState<string | null>(null); // e-mail qui vient d'être demandé
  const [editing, setEditing] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ id: number; what: "delete" | "reset" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    auth.users.list().then(setUsers).catch((e) => setError(authMessage(e)));
  }, []);
  useEffect(load, [load]);

  /** Vrai si l'action a abouti. */
  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setTold(null);
    setElsewhere(false);
    try {
      await fn();
      load();
      return true;
    } catch (e) {
      setError(authMessage(e));
      setElsewhere(e instanceof AuthError && e.code === "email_elsewhere");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="accounts">
      {error && (
        <p className="error" role="alert">
          {error} {elsewhere && <a className="auth-link" href={href({ name: "share-form" })}>Créer un partage</a>}
        </p>
      )}
      {temp && <TempPassword {...temp} onClose={() => setTemp(null)} />}
      {told && <p className="notice acc-told" role="status">{told}</p>}
      <div className="acc-layout">
      <section className="acc-list" aria-label="Utilisateurs de l'instance">
        <p className="acc-count">{users ? `${users.length} utilisateur${users.length > 1 ? "s" : ""} · ${tally(users)}` : "Chargement…"}</p>
      <table className="acc-table">
        <thead>
          <tr>
            <th>Utilisateur</th>
            <th>Rôle</th>
            <th>Dernière connexion</th>
            <th>État</th>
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
              <tr key={u.id}>
                <td>
                  <div className="who">{u.name || u.username}</div>
                  {u.name && <div className="hint">{u.username}</div>}
                  {u.email && <div className="hint">{u.email}</div>}
                </td>
                <td><span className={`acc-badge ${BADGE[u.profile]}`}>{ROLE_LABEL[u.profile]}</span></td>
                <td>{when(u.last_login_at)}</td>
                <td>
                  {!u.activated ? <span className="acc-state is-wait">Invitation envoyée</span>
                    : u.must_change_password ? <span className="acc-state is-wait">Mot de passe temporaire</span>
                    : <span className="acc-state is-on">Actif</span>}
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
                      <button className="btn small" onClick={() => setEditing(u.id)}>Modifier</button>
                      <button className="btn small" onClick={() => setConfirm({ id: u.id, what: "reset" })}>Réinitialiser</button>
                      {u.id !== me.id && <button className="btn small danger" onClick={() => setConfirm({ id: u.id, what: "delete" })}>Supprimer</button>}
                    </>
                  )}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      </section>
      <NewUser busy={busy} mail={mail} onCreate={(body) => run(async () => {
        const r = await auth.users.create(body);
        if (r.temporary_password === null) {
          setTemp(null);
          setTold(`Invitation envoyée à ${r.user.email} : le compte ${r.user.username} s'ouvrira quand la personne aura choisi son mot de passe.`);
        } else setTemp({ username: r.user.username, password: r.temporary_password });
      })} />
      </div>
    </div>
  );
}

function NewUser({ busy, mail, onCreate }: { busy: boolean; mail: boolean; onCreate: (b: { username: string; name?: string; email?: string; profile: Profile }) => Promise<boolean> }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [typed, setTyped] = useState<string | null>(null); // identifiant choisi à la main ; sinon, d'après l'adresse
  const [profile, setProfile] = useState<Profile>("reader");
  const username = typed ?? usernameOf(email);
  const invite = mail && !!email.trim();
  return (
    <form
      className="acc-invite"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!(await onCreate({ username, name: name || undefined, email: email || undefined, profile }))) return;
        setEmail("");
        setName("");
        setTyped(null);
        setProfile("reader");
      }}
    >
      <h2>{mail ? "Inviter quelqu'un" : "Ajouter quelqu'un"}</h2>
      <label className="f">E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={mail ? "" : "Facultatif"} autoCapitalize="none" /></label>
      <label className="f">Nom affiché<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Facultatif" /></label>
      <label className="f">
        Identifiant de connexion
        <input value={username} onChange={(e) => setTyped(e.target.value || null)} autoCapitalize="none" required />
      </label>
      <fieldset className="acc-roles">
        <legend>Rôle dans cette instance</legend>
        {ROLES.map(({ role, what }) => (
          <label key={role}>
            <input type="radio" name="role" checked={profile === role} onChange={() => setProfile(role)} />
            <span><strong>{ROLE_LABEL[role]}</strong><span className="hint">{what}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="hint">
        Un compte n'appartient qu'à une photothèque. Quelqu'un qui en a déjà un ailleurs sur ce serveur verra vos photos par un
        partage plutôt que comme utilisateur.
      </p>
      <button className="btn primary" type="submit" disabled={busy || !username}>{invite ? "Envoyer l'invitation" : "Créer le compte"}</button>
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
        <select className="select" aria-label="Rôle" value={profile} onChange={(e) => setProfile(e.target.value as Profile)}>
          {ROLES.map(({ role }) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}
        </select>
        {profile !== user.profile && <div className="hint">Changer de rôle déconnecte ce compte.</div>}
      </td>
      <td colSpan={2} />
      <td className="acts">
        <button className="btn small primary" disabled={busy} onClick={() => onSave({ username, name, email, profile })}>Enregistrer</button>
        <button className="btn small" onClick={onCancel}>Annuler</button>
      </td>
    </tr>
  );
}
