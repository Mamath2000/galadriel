import { useCallback, useEffect, useRef, useState } from "react";
import { authMessage } from "../auth/api";
import { useAuth } from "../auth/AuthProvider";
import { ResetChoice } from "../auth/ResetChoice";
import { TempPassword } from "../auth/TempPassword";
import { hosting, type InstanceInfo, type Overview, type Owner } from "./api";
import { bytes, count, when } from "./format";
import { InstanceForm } from "./InstanceForm";

type Secret = { username: string; password: string };

/** Les instances du serveur : propriétaire, comptes, nombre de photos, occupation (maquette 16, homelab#469). */
export function Instances() {
  const { mail } = useAuth();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [told, setTold] = useState<string | null>(null); // ce qui vient d'être fait

  const load = useCallback(
    (background = false) =>
      hosting.overview(background).then(setData).catch((e) => setError(authMessage(e))),
    [],
  );
  useEffect(() => void load(), [load]);
  // serveur neuf : le formulaire de la première instance s'ouvre de lui-même, une fois
  const offered = useRef(false);
  useEffect(() => {
    if (!data || offered.current) return;
    offered.current = true;
    if (data.instances.length === 0) setCreating(true);
  }, [data]);
  // l'occupation se mesure en tâche de fond sur le serveur : on revient la chercher
  useEffect(() => {
    if (!data?.measuring) return;
    const t = setTimeout(() => void load(true), 2000);
    return () => clearTimeout(t);
  }, [data, load]);

  const act = async (fn: () => Promise<void>) => {
    setError(null);
    setTold(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(authMessage(e));
    }
  };

  const used = data?.instances.reduce((n, i) => n + (i.size ?? 0), 0) ?? 0;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">Console · gestion des instances</div>
          <h1>Instances</h1>
        </div>
        {data && (
          <div className="sub">
            {count(data.instances.length)} {data.instances.length > 1 ? "instances" : "instance"} · {bytes(used)} utilisés ·{" "}
            {bytes(data.disk.free)} libres sur {bytes(data.disk.total)}
          </div>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {secret && <TempPassword username={secret.username} password={secret.password} onClose={() => setSecret(null)} />}
      {told && <p className="notice cs-next" role="status">{told}</p>}
      <div className="cs-columns">
        <section className="cs-panel cs-list" aria-label="Liste des instances">
          <div className="cs-panel-head">
            <span>Le gestionnaire voit des tailles et des nombres, jamais les photos.</span>
            <button className="btn primary" onClick={() => setCreating(true)} disabled={creating}>Nouvelle instance</button>
          </div>
          <div className="cs-scroll">
            <table className="acc-table cs-table">
              <thead>
                <tr>
                  <th>Instance</th>
                  <th>Propriétaire</th>
                  <th>Comptes</th>
                  <th>Photos</th>
                  <th>Occupation</th>
                  <th>État</th>
                  <th><span className="sr">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data?.instances.map((i) => (
                  <Row
                    key={i.id}
                    instance={i}
                    total={data.disk.total}
                    onRename={(name) => act(async () => void (await hosting.rename(i.id, name)))}
                    mail={mail}
                    onLink={(o) =>
                      act(async () => {
                        await hosting.sendLink(i.id, o.id);
                        setTold(`${o.activated ? "Lien de mot de passe envoyé" : "Nouvelle invitation envoyée"} à ${o.email}.`);
                      })
                    }
                    onReset={(o) =>
                      act(async () => {
                        const r = await hosting.resetOwner(i.id, o.id);
                        setSecret({ username: r.username, password: r.temporary_password });
                      })
                    }
                  />
                ))}
                {data && data.instances.length === 0 && (
                  <tr><td colSpan={7} className="hint">Aucune instance : créez la première avec son propriétaire.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        {creating && (
          <InstanceForm
            mail={mail}
            onClose={() => setCreating(false)}
            onCreated={(created) => {
              setCreating(false);
              setError(null);
              const { owner, temporary_password: password } = created;
              setSecret(password === null ? null : { username: owner.username, password });
              setTold(
                `Instance « ${created.name} » créée. ` +
                  (password === null
                    ? `Une invitation part à ${owner.email} : son propriétaire choisira son mot de passe.`
                    : "Son propriétaire peut se connecter à Galadriel dès maintenant, sans redémarrage."),
              );
              void load();
            }}
          />
        )}
      </div>
    </>
  );
}

interface RowProps {
  instance: InstanceInfo;
  total: number;
  mail: boolean;
  onLink: (owner: Owner) => Promise<void>;
  onRename: (name: string) => Promise<void>;
  onReset: (owner: Owner) => Promise<void>;
}

function Row({ instance: i, total, mail, onRename, onLink, onReset }: RowProps) {
  const [name, setName] = useState<string | null>(null); // en cours de renommage
  const [reset, setReset] = useState<Owner | null>(null); // réinitialisation à confirmer
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    await fn();
    setBusy(false);
    setName(null);
    setReset(null);
  };
  // le propriétaire s'est-il déjà connecté ?
  const active = i.owners.some((o) => o.last_login_at);

  return (
    <tr>
      <td>
        {name === null ? (
          <div className="cs-name">
            <span className="cs-initial" aria-hidden="true">{i.name[0]?.toUpperCase()}</span>
            <div>
              <div className="who">{i.name}</div>
              <div className="hint">{i.id} · créée le {when(i.created_at)}</div>
            </div>
          </div>
        ) : (
          <form id={`rename-${i.id}`} onSubmit={(e) => { e.preventDefault(); void run(() => onRename(name)); }}>
            <input aria-label="Nom de l'instance" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus required />
          </form>
        )}
      </td>
      <td>
        {i.owners.map((o) => (
          <div key={o.id}>
            {o.name || o.username}
            <div className="hint">{[o.name && o.username, o.email].filter(Boolean).join(" · ")}</div>
          </div>
        ))}
        {i.owners.length === 0 && <span className="acc-badge is-warn">Aucun</span>}
      </td>
      <td>{count(i.accounts)}</td>
      <td>{i.photos === null ? <span className="acc-badge is-warn">Base illisible</span> : count(i.photos)}</td>
      <td>
        {i.size === null ? (
          <span className="hint">Mesure en cours…</span>
        ) : (
          <div title={i.measured_at ? `Mesurée le ${when(i.measured_at)}` : undefined}>
            {bytes(i.size)}
            <div className="cs-bar"><span style={{ width: `${Math.min(100, (i.size / total) * 100)}%` }} /></div>
          </div>
        )}
      </td>
      <td>
        <span className={`acc-badge ${active ? "cs-ok" : "is-admin"}`}>
          {active ? "Active" : i.owners.some((o) => !o.activated) ? "Invitation en attente" : "Jamais connecté"}
        </span>
      </td>
      <td className="acts">
        {/* `key` : sans elle, React garde le bouton « Renommer » et en fait le bouton d'envoi pendant son propre clic, qui
            soumet alors l'ancien nom */}
        {name !== null ? (
          <>
            <button key="save" className="btn small primary" type="submit" form={`rename-${i.id}`} disabled={busy || !name.trim()}>Enregistrer</button>
            <button className="btn small" onClick={() => setName(null)}>Annuler</button>
          </>
        ) : reset ? (
          <ResetChoice account={reset} mail={mail} busy={busy} onCancel={() => setReset(null)}
            onLink={() => run(() => onLink(reset))} onTemporary={() => run(() => onReset(reset))} />
        ) : (
          <>
            <button key="rename" type="button" className="btn small" onClick={() => setName(i.name)}>Renommer</button>
            {i.owners.map((o) => (
              <button key={o.id} className="btn small" onClick={() => setReset(o)}>
                Réinitialiser {i.owners.length > 1 ? o.username : "le mot de passe"}
              </button>
            ))}
          </>
        )}
      </td>
    </tr>
  );
}
