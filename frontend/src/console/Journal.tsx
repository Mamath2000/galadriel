import { useEffect, useState } from "react";
import { authMessage } from "../auth/api";
import { hosting, type ConsoleEvent } from "./api";
import { when } from "../format";

/** Ce que les gestionnaires ont fait, du plus récent au plus ancien (200 derniers événements). */
export function Journal() {
  const [events, setEvents] = useState<ConsoleEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    hosting.journal().then(setEvents).catch((e) => setError(authMessage(e)));
  }, []);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="crumb">Console · gestion des instances</div>
          <h1>Journal</h1>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="cs-panel cs-scroll" aria-label="Journal">
        <table className="acc-table cs-table">
          <thead>
            <tr><th>Date</th><th>Gestionnaire</th><th>Instance</th><th>Action</th></tr>
          </thead>
          <tbody>
            {events?.map((e) => (
              <tr key={e.id}>
                <td>{when(e.at)}</td>
                <td>{e.manager ?? <span className="hint">Ligne de commande</span>}</td>
                <td>{e.instance_id ?? <span className="hint">—</span>}</td>
                <td>{e.summary}</td>
              </tr>
            ))}
            {events?.length === 0 && <tr><td colSpan={4} className="hint">Rien pour l'instant.</td></tr>}
          </tbody>
        </table>
      </section>
    </>
  );
}
