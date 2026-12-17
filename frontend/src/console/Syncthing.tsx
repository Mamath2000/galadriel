import { useCallback, useEffect, useState } from "react";
import { coded } from "../auth/api";
import { call } from "../library/api";
import { when } from "../format";

/** Synchro des téléphones (homelab#471) : la console relie Galadriel à Syncthing et applique ce que les instances
 *  demandent ; elle n'active rien elle-même. Des nombres, jamais un nom de fichier. */
interface SyncOverview {
  settings: { url: string; inbox: string; api_key: boolean };
  configured: boolean;
  server_device_id: string | null;
  version: string | null;
  checked_at: string | null;
  error: string | null;
  paused_until: string | null;
  instances: { id: string; enabled: boolean; devices: number; folders: number; pending: number; applied_at: string | null; error: string | null }[];
}

export function Syncthing() {
  const [data, setData] = useState<SyncOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => call<SyncOverview>("/api/syncthing").then(setData).catch((e) => setError((e as Error).message)), []);
  useEffect(() => void load(), [load]);

  const test = async () => {
    setBusy(true);
    setError(null);
    try {
      await coded("/api/syncthing/test", { method: "POST" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      void load();
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">Console · réglages</div>
          <h1>Syncthing</h1>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {data && (
        <div className="cs-columns">
          <section className="cs-panel" aria-label="Réglages">
            <div className="cs-panel-head"><h2>Réglages</h2><span>Lus dans syncthing.env, à côté du compose.</span></div>
            <dl className="cs-settings">
              <dt>Adresse de l'API</dt><dd>{data.settings.url || <span className="hint">absente</span>}</dd>
              <dt>Clé de l'API</dt><dd>{data.settings.api_key ? "donnée" : <span className="hint">absente</span>}</dd>
              <dt>Boîtes d'arrivée vues par Syncthing</dt><dd>{data.settings.inbox}</dd>
              <dt>ID du serveur</dt><dd>{data.server_device_id ? <code>{data.server_device_id}</code> : <span className="hint">inconnu</span>}</dd>
              <dt>Version</dt><dd>{data.version ?? "—"}</dd>
              <dt>Dernier contact</dt><dd>{data.checked_at ? when(data.checked_at) : "—"}</dd>
            </dl>
            {data.error && <p className="error">{data.error}</p>}
            {data.paused_until && <p className="hint">Nouvel essai le {when(data.paused_until)}.</p>}
            <button className="btn" disabled={busy || !data.configured} onClick={() => void test()}>Tester et appliquer</button>
          </section>
          <section className="cs-panel" aria-label="Instances">
            <div className="cs-panel-head"><h2>Instances</h2><span>Activée par son propriétaire, depuis l'instance.</span></div>
            <table className="acc-table cs-table">
              <thead><tr><th>Instance</th><th>Synchro</th><th>Téléphones</th><th>Dossiers</th><th>Appliqué</th></tr></thead>
              <tbody>
                {data.instances.map((i) => (
                  <tr key={i.id}>
                    <td>{i.id}</td>
                    <td>{i.enabled ? "activée" : "coupée"}</td>
                    <td>{i.devices}</td>
                    <td>{i.folders}</td>
                    <td>
                      {i.pending > 0 ? "en attente" : i.applied_at ? when(i.applied_at) : "—"}
                      {i.error && <div className="hint">{i.error}</div>}
                    </td>
                  </tr>
                ))}
                {data.instances.length === 0 && <tr><td colSpan={5} className="hint">Aucune instance n'a encore activé la synchro.</td></tr>}
              </tbody>
            </table>
          </section>
        </div>
      )}
    </>
  );
}
