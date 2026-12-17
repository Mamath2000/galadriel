import { useState } from "react";
import { authMessage } from "../auth/api";
import { hosting, type InstanceInfo } from "./api";

/** Nom de l'instance, nom et adresse de ses propriétaires. Les identifiants ne changent jamais. */
export function EditForm({ instance, onSaved, onClose }: { instance: InstanceInfo; onSaved: (told: string) => void; onClose: () => void }) {
  const [name, setName] = useState(instance.name);
  const [owners, setOwners] = useState(instance.owners.map((o) => ({ ...o, name: o.name ?? "", email: o.email ?? "" })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: number, patch: { name?: string; email?: string }) =>
    setOwners((all) => all.map((o) => (o.id === id ? { ...o, ...patch } : o)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (name !== instance.name) await hosting.update(instance.id, { name });
      const invited: string[] = [];
      for (const o of owners) {
        const before = instance.owners.find((x) => x.id === o.id)!;
        if (o.name === (before.name ?? "") && o.email === (before.email ?? "")) continue;
        const r = await hosting.updateOwner(instance.id, o.id, { name: o.name, email: o.email });
        if (r.invited) invited.push(r.email!);
      }
      onSaved(invited.length ? `Modifications enregistrées. Nouvelle invitation envoyée à ${invited.join(", ")}.` : "Modifications enregistrées.");
    } catch (err) {
      setError(authMessage(err));
      setBusy(false);
    }
  };

  return (
    <aside className="cs-panel cs-form" aria-label={`Modifier ${instance.name}`}>
      <form className="auth-form" onSubmit={submit}>
        <h2>Modifier l'instance</h2>
        <label>
          Nom de l'instance
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus required />
          <span className="hint">L'identifiant ({instance.id}) ne change pas.</span>
        </label>
        {owners.map((o) => (
          <fieldset className="cs-owner" key={o.id}>
            <legend>Propriétaire · {o.username}</legend>
            <label>
              Nom
              <input value={o.name} onChange={(e) => set(o.id, { name: e.target.value })} placeholder="Facultatif" maxLength={120} />
            </label>
            <label>
              E-mail
              <input type="email" value={o.email} onChange={(e) => set(o.id, { email: e.target.value })} required={!o.activated} />
              <span className="hint">Changer l'adresse annule les liens déjà envoyés.</span>
            </label>
          </fieldset>
        ))}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="cs-foot">
          <button className="btn" type="button" onClick={onClose}>Annuler</button>
          <button className="btn primary" type="submit" disabled={busy || !name.trim()}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
        </div>
      </form>
    </aside>
  );
}
