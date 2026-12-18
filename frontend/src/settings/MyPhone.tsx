import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthProvider";
import { href } from "../router";
import { QrCode } from "./QrCode";
import { sync, syncMessage, syncText, type MySync, type SyncDeviceInfo } from "./sync";

type Run = (fn: () => Promise<MySync>) => Promise<boolean>;

/** Mon compte › Synchro du mobile : associer son téléphone (un seul), puis voir les partages créés dessus. */
export function MyPhone() {
  const { isOwner } = useAuth();
  const [view, setView] = useState<MySync | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => sync.mine().then(setView).catch((e) => setError(syncMessage(e))), []);
  const moving = !!view && (view.pairing !== null || view.pending > 0);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const t = window.setInterval(() => void load(), moving ? 3000 : 15_000); // la console passe toutes les 10 secondes
    return () => window.clearInterval(t);
  }, [load, moving]);

  const run: Run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      setView(await fn());
      return true;
    } catch (e) {
      setError(syncMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ph-card ac-phone" aria-labelledby="ac-phone">
      <div className="ph-head">
        <h2 id="ac-phone">Synchro du mobile</h2>
        {view && view.devices.length > 0 && <span className={`acc-badge ${view.enabled ? "ph-on" : "is-warn"}`}>{view.enabled ? "Associé" : "Coupée"}</span>}
        {view && view.pending > 0 && <span className="hint" role="status">Application en cours…</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!view ? (
        !error && <p className="hint">Chargement…</p>
      ) : !view.available ? (
        <p className="ph-text">{syncText("sync_unavailable")}</p>
      ) : (
        <>
          {!view.enabled && (
            <p className="ph-text">
              La synchro n'est pas activée pour cette photothèque.{" "}
              {isOwner ? <a className="auth-link" href={href({ name: "settings", section: "sync" })}>L'activer dans les paramètres</a> : "Demandez-le au propriétaire."}
            </p>
          )}
          {view.devices.map((d) => <Phone key={d.device_id} d={d} busy={busy} run={run} />)}
          {view.enabled && view.devices.length === 0 && <Pair view={view} busy={busy} run={run} />}
        </>
      )}
    </section>
  );
}

function Pair({ view, busy, run }: { view: MySync; busy: boolean; run: Run }) {
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);
  const id = view.server_device_id!;
  const waiting = view.pairing && !view.pairing.error;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => sync.pair(code)).then((ok) => ok && setCode(""));
  };
  return (
    <div className="ph-pair">
      <figure>
        <QrCode value={id} label="QR code de l'identifiant du serveur" />
        {/* le presse-papiers demande HTTPS : sans lui, l'identifiant se sélectionne à la main */}
        {navigator.clipboard && (
          <button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(id).then(() => setCopied(true))}>
            {copied ? "Identifiant copié" : "Copier l'identifiant"}
          </button>
        )}
      </figure>
      <ol className="ph-steps">
        <li>
          Sur le téléphone, installez <strong>Syncthing-Fork</strong>.
        </li>
        <li>
          Onglet <strong>Appareils</strong>, ajoutez un appareil et <strong>scannez ce QR code</strong>. Si vous lisez cette page sur le téléphone, copiez
          l'identifiant : <code>{id}</code>
        </li>
        <li>
          Dans le menu de Syncthing-Fork, <strong>Afficher l'ID</strong>, puis donnez ici ses 4 premiers caractères :
          {waiting ? (
            <div className="ph-wait" role="status">
              <span>Recherche du téléphone <strong>{view.pairing!.code}…</strong> Gardez Syncthing-Fork ouvert, cela prend moins d'une minute.</span>
              <button type="button" className="btn small" disabled={busy} onClick={() => void run(sync.cancel)}>Annuler</button>
            </div>
          ) : (
            <form className="ph-code-form" onSubmit={submit}>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Premiers caractères de l'identifiant du téléphone"
                placeholder="XXXX" maxLength={7} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
              <button className="btn primary" disabled={busy || code.trim().length < 4}>Associer</button>
            </form>
          )}
          {view.pairing?.error && <p className="error" role="alert">{syncText(view.pairing.error)}</p>}
        </li>
      </ol>
    </div>
  );
}

function Phone({ d, busy, run }: { d: SyncDeviceInfo; busy: boolean; run: Run }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <div className="ph-device">
        <div>
          <strong>{d.name}</strong>
          <div className="hint">Associé le {new Date(d.added_at + "Z").toLocaleDateString("fr-FR")} · <code title={d.device_id}>{d.device_id.slice(0, 7)}…</code></div>
        </div>
        {confirm ? (
          <div className="ph-confirm">
            <span className="hint">Retirer ce téléphone ? Les photos déjà reçues restent.</span>
            <button type="button" className="btn small danger" disabled={busy} onClick={() => void run(() => sync.removeDevice(d.device_id))}>Oui</button>
            <button type="button" className="btn small" onClick={() => setConfirm(false)}>Non</button>
          </div>
        ) : (
          <button type="button" className="btn small" onClick={() => setConfirm(true)}>Retirer</button>
        )}
      </div>
      {d.error && <p className="error">Partage refusé : {d.error}.</p>}
      <h3>Répertoires synchronisés</h3>
      {d.folders.length === 0 ? (
        <p className="ph-text">Aucun pour l'instant. Créez le premier sur le téléphone.</p>
      ) : (
        <table className="acc-table">
          <thead><tr><th>Partage</th><th>Lot dans l'Atelier</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>
            {d.folders.map((f) => (
              <tr key={f.id} className={f.removed ? "ph-removed" : undefined}>
                <td className="who">{f.label}</td>
                <td>{f.removed ? <span className="hint">Retiré : plus rien n'est reçu</span> : f.lot}</td>
                <td className="acts">
                  <button type="button" className="btn small" disabled={busy} onClick={() => void run(() => (f.removed ? sync.acceptFolder(f.id) : sync.removeFolder(f.id)))}>
                    {f.removed ? "Reprendre" : "Retirer"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <details className="ph-how" open={d.folders.length === 0}>
        <summary>Ajouter un répertoire photo</summary>
        <ol className="ph-steps">
          <li>Dans Syncthing-Fork, onglet <strong>Partages</strong>, touchez l'icône d'ajout en haut à droite.</li>
          <li>Donnez un nom (ce sera celui du lot), choisissez le répertoire, et activez l'appareil du serveur.</li>
          <li>Type de partage : <strong>Envoi seul</strong>. Le serveur vide sa boîte d'arrivée quand vous analysez la boîte d'arrivée : en envoi et réception, vos photos seraient effacées du téléphone.</li>
        </ol>
        <p className="hint">Le partage apparaît ici tout seul. Une photo effacée du téléphone avant l'ouverture du lot disparaît aussi de la boîte d'arrivée.</p>
      </details>
    </>
  );
}
