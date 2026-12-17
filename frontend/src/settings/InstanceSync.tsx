import { useCallback, useEffect, useState } from "react";
import { sync, syncMessage, syncText, type InstanceSync as View } from "./sync";

/** Paramètres › Synchro mobile : activer la synchro de l'instance, voir et retirer les téléphones de chacun. */
export function InstanceSync() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const load = useCallback(() => sync.instance().then(setView).catch((e) => setError(syncMessage(e))), []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(t);
  }, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setConfirm(null);
      await load();
    } catch (e) {
      setError(syncMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!view) return error ? <p className="error" role="alert">{error}</p> : <p className="hint">Chargement…</p>;
  return (
    <div className="st-stack">
      {error && <p className="error" role="alert">{error}</p>}
      <section className="ph-card" aria-labelledby="is-sync">
        <div className="ph-head">
          <h2 id="is-sync">Réception des photos des téléphones</h2>
          <span className={`acc-badge ${view.enabled ? "ph-on" : "is-warn"}`}>{view.enabled ? "Activée" : "Coupée"}</span>
        </div>
        {view.available ? (
          <label className="check">
            <input type="checkbox" checked={view.enabled} disabled={busy} onChange={(e) => void run(() => sync.enable(e.target.checked))} />
            Permettre aux propriétaires et aux opérateurs d'associer leur téléphone
          </label>
        ) : (
          <p className="ph-text">{syncText("sync_unavailable")}</p>
        )}
        <p className="hint">
          Chacun associe le sien depuis Mon compte. Couper la synchro arrête la réception ; les photos déjà reçues et les associations sont gardées.
          {view.pending > 0 ? " Application en cours…" : ""}
        </p>
        {view.error && <p className="error">{view.error}</p>}
      </section>
      <section className="acc-list" aria-label="Téléphones de l'instance">
        <p className="acc-count">{view.devices.length === 0 ? "Aucun téléphone associé" : `${view.devices.length} téléphone${view.devices.length > 1 ? "s" : ""}`}</p>
        {view.devices.length > 0 && (
          <table className="acc-table">
            <thead><tr><th>Utilisateur</th><th>Téléphone</th><th>Répertoires synchronisés</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {view.devices.map((d) => (
                <tr key={d.device_id}>
                  <td className="who">{d.user}</td>
                  <td>{d.name}<div className="hint">{d.device_id.slice(0, 7)}…</div></td>
                  <td>
                    {d.folders.filter((f) => !f.removed).map((f) => f.label).join(", ") || <span className="hint">Aucun</span>}
                    {d.error && <div className="error">{d.error}</div>}
                  </td>
                  <td className="acts">
                    {confirm === d.device_id ? (
                      <>
                        <span className="hint">Retirer ce téléphone ?</span>
                        <button type="button" className="btn small danger" disabled={busy} onClick={() => void run(() => sync.removeDevice(d.device_id))}>Oui</button>
                        <button type="button" className="btn small" onClick={() => setConfirm(null)}>Non</button>
                      </>
                    ) : (
                      <button type="button" className="btn small" onClick={() => setConfirm(d.device_id)}>Retirer</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
