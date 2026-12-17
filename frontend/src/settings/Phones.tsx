import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AuthError, coded } from "../auth/api";
import { useAuth } from "../auth/AuthProvider";
import { json } from "../library/api";
import "./settings.css";

/** Synchro du téléphone (homelab#471), vue de l'instance : la console applique ce qui est demandé ici. */
interface SyncFolderInfo { id: number; label: string; folder_id: string; lot: string }
interface SyncDeviceInfo { device_id: string; name: string; user: string | null; mine: boolean; added_at: string; folders: SyncFolderInfo[] }
interface SyncView {
  available: boolean;
  server_device_id: string | null;
  enabled: boolean;
  applied_at: string | null;
  error: string | null;
  pending: number;
  last_refused: string | null;
  can_enable: boolean;
  devices: SyncDeviceInfo[];
}

const MESSAGES: Record<string, string> = {
  sync_unavailable: "La synchro n'est pas encore réglée sur ce serveur : voyez avec la personne qui le gère.",
  invalid_device_id: "Identifiant d'appareil invalide : recopiez-le depuis Syncthing sur le téléphone (8 groupes de 7 caractères).",
  device_taken: "Ce téléphone est déjà déclaré : un téléphone n'envoie que dans une seule photothèque.",
  too_many_devices: "Trop de téléphones pour cette photothèque.",
  too_many_folders: "Trop de dossiers pour ce téléphone.",
  invalid_folder_label: "Nom de dossier invalide : lettres, chiffres, espaces et - . ' ( ), 40 caractères au plus.",
  folder_taken: "Ce dossier existe déjà.",
  sync_too_many_requests: "Trop de changements en une heure : réessayez plus tard.",
};
const message = (e: unknown) => (e instanceof AuthError ? MESSAGES[e.code] ?? e.code : (e as Error).message);
const when = (iso: string) => new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

const api = {
  view: () => coded<SyncView>("/api/sync"),
  enable: (enabled: boolean) => coded<SyncView>("/api/sync", json("PUT", { enabled })),
  addDevice: (device_id: string, name: string) => coded<SyncView>("/api/sync/devices", json("POST", { device_id, name })),
  removeDevice: (id: string) => coded<SyncView>(`/api/sync/devices/${id}`, { method: "DELETE" }),
  addFolder: (id: string, label: string) => coded<SyncView>(`/api/sync/devices/${id}/folders`, json("POST", { label })),
  removeFolder: (id: number) => coded<SyncView>(`/api/sync/folders/${id}`, { method: "DELETE" }),
};

/** Réglages › Téléphones : activer la synchro (propriétaire), déclarer son téléphone et ses dossiers. */
export function Phones() {
  const { user } = useAuth();
  const [view, setView] = useState<SyncView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.view().then(setView).catch((e) => setError(message(e))), []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 15_000); // la console applique en quelques secondes
    return () => window.clearInterval(t);
  }, [load]);

  const run = async (fn: () => Promise<SyncView>) => {
    setBusy(true);
    setError(null);
    try {
      setView(await fn());
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!view) return error ? <p className="error">{error}</p> : <p className="hint">Chargement…</p>;
  if (!view.available) return <div className="notice">La synchro n'est pas encore réglée sur ce serveur : voyez avec la personne qui le gère.</div>;
  const mine = view.devices.some((d) => d.mine);
  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="ph-layout">
        <div className="ph-main">
          <section className="ph-card" aria-labelledby="ph-sync">
            <div className="ph-head">
              <h2 id="ph-sync">Synchro de la photothèque</h2>
              <span className={`acc-badge ${view.enabled ? "ph-on" : "is-warn"}`}>{view.enabled ? "Activée" : "Coupée"}</span>
            </div>
            {view.can_enable ? (
              <label className="check">
                <input type="checkbox" checked={view.enabled} disabled={busy} onChange={(e) => void run(() => api.enable(e.target.checked))} />
                Recevoir les scans des téléphones déclarés
              </label>
            ) : (
              <p className="ph-text">{view.enabled ? "Activée par le propriétaire." : "Le propriétaire de la photothèque doit l'activer."}</p>
            )}
            {(view.pending > 0 || view.applied_at) && (
              <p className="hint">{view.pending > 0 ? "Changement en cours d'application…" : `Appliqué le ${when(view.applied_at!)}.`}</p>
            )}
            {view.error && <p className="error">{view.error}</p>}
            {view.server_device_id && <Code label="Identifiant du serveur, à ajouter comme appareil sur le téléphone" value={view.server_device_id} />}
          </section>

          {view.devices.map((d) => (
            <Device key={d.device_id} d={d} busy={busy} run={run} canRemove={d.mine || view.can_enable} />
          ))}
          {!mine && <NewDevice busy={busy} onAdd={(id, name) => run(() => api.addDevice(id, name))} />}
        </div>

        <aside className="ph-card ph-help" aria-labelledby="ph-help">
          <h2 id="ph-help">Sur le téléphone</h2>
          <ol className="ph-steps">
            <li>Installer <strong>Syncthing-Fork</strong>, puis ajouter un appareil avec l'identifiant du serveur.</li>
            <li>Dans son menu, <strong>Afficher l'ID</strong> : le recopier ici pour déclarer le téléphone.</li>
            <li><strong>Ajouter un dossier</strong> ici. Chaque dossier devient un lot de l'Atelier.</li>
            <li>Le serveur propose le dossier au téléphone : l'accepter, choisir le dossier des scans, type <strong>Envoi seul</strong>.</li>
          </ol>
          <p className="hint">Une photo effacée du téléphone avant l'ouverture du lot disparaît aussi de la boîte d'arrivée.</p>
          {user.profile === "owner" && <p className="hint">Chaque nouveau téléphone est signalé par e-mail aux propriétaires.</p>}
        </aside>
      </div>
    </>
  );
}

/** Identifiant à recopier ; le bouton demande un contexte sécurisé (HTTPS), absent en accès direct sur le réseau local. */
function Code({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ph-code">
      <span className="hint">{label}</span>
      <div>
        <code>{value}</code>
        {navigator.clipboard && (
          <button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>
            {copied ? "Copié" : "Copier"}
          </button>
        )}
      </div>
    </div>
  );
}

function Device({ d, busy, run, canRemove }: { d: SyncDeviceInfo; busy: boolean; run: (fn: () => Promise<SyncView>) => Promise<boolean>; canRemove: boolean }) {
  const [label, setLabel] = useState("");
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.addFolder(d.device_id, label.trim()))) setLabel("");
  };
  return (
    <section className="ph-card" aria-label={d.name}>
      <div className="ph-head">
        <h2>{d.name}</h2>
        {!d.mine && d.user && <span className="acc-badge">{d.user}</span>}
        {canRemove && <button className="btn small danger ph-end" disabled={busy} onClick={() => void run(() => api.removeDevice(d.device_id))}>Retirer ce téléphone</button>}
      </div>
      <code className="ph-id">{d.device_id}</code>
      <h3>Dossiers</h3>
      {d.folders.length === 0 ? (
        <p className="hint">{d.mine ? "Aucun dossier : ajoutez-en un ci-dessous (« Scans », par exemple)." : "Aucun dossier."}</p>
      ) : (
        <table className="acc-table">
          <thead><tr><th>Dossier</th><th>Lot dans l'Atelier</th><th>ID Syncthing</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>
            {d.folders.map((f) => (
              <tr key={f.id}>
                <td className="who">{f.label}</td>
                <td>{f.lot}</td>
                <td><code>{f.folder_id}</code></td>
                <td className="acts">{canRemove && <button className="btn small" disabled={busy} onClick={() => void run(() => api.removeFolder(f.id))}>Retirer</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {d.mine && (
        <form className="ph-add" onSubmit={add}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Nom du nouveau dossier" placeholder="Nom du dossier (ex. Scans)" maxLength={40} />
          <button className="btn primary" disabled={busy || !label.trim()}>Ajouter un dossier</button>
        </form>
      )}
    </section>
  );
}

function NewDevice({ busy, onAdd }: { busy: boolean; onAdd: (id: string, name: string) => Promise<boolean> }) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await onAdd(id.trim(), name.trim())) {
      setId("");
      setName("");
    }
  };
  return (
    <form className="ph-card auth-form ph-new" onSubmit={submit}>
      <h2>Déclarer mon téléphone</h2>
      <label>
        Identifiant de l'appareil
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="XXXXXXX-XXXXXXX-…" autoCapitalize="characters" spellCheck={false} />
      </label>
      <label>
        Nom
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mon téléphone" maxLength={60} />
      </label>
      <p className="hint">Les dossiers s'ajoutent ensuite.</p>
      <button className="btn primary" disabled={busy || !id.trim()}>Déclarer</button>
    </form>
  );
}
