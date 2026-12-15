import { useEffect, useState } from "react";

/** Mot de passe temporaire, affiché une seule fois. */
export function TempPassword({ username, password, onClose }: { username: string; password: string; onClose: () => void }) {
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
