import { useEffect, useRef } from "react";

/** Confirmation avant d'annuler la retouche d'un groupe (homelab#487). « Continuer » a le focus ; Échap ou un clic à côté
 * ferment. `checked` : photos validées, à valider de nouveau ; `lots` : lots dont viennent les photos. */
export function ResetDialog(p: { name: string; checked: number; lots: number; busy?: boolean; error?: string | null; onClose: () => void; onConfirm: () => void }) {
  const stay = useRef<HTMLButtonElement>(null);
  const close = useRef(p.onClose);
  close.current = () => !p.busy && p.onClose();
  useEffect(() => {
    stay.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close.current()}>
      <div className="dialog at-reset" role="dialog" aria-modal="true" aria-labelledby="at-reset-title" aria-describedby="at-reset-sub">
        <h2 id="at-reset-title">Annuler la retouche de « {p.name} » ?</h2>
        <p className="dialog-sub" id="at-reset-sub">Le groupe retourne à l'étape Trier et grouper. Les options seront redemandées.{p.lots > 1 && ` Ses photos viennent de ${p.lots} lots : il y aura un groupe par lot.`}</p>
        <div className="at-reset-cols">
          <div>
            <h3>Conservé</h3>
            <ul>
              <li>Rotations, miroirs et cadres</li>
              <li>Tags du groupe et des photos</li>
              <li>Descriptions</li>
              <li>Ordre et mises de côté</li>
            </ul>
          </div>
          <div>
            <h3 className="lost">Effacé</h3>
            <ul>
              <li>{p.checked > 1 ? `${p.checked} validations` : `${p.checked} validation`}</li>
              <li>Nom du groupe</li>
              <li>Dates, lieux et GPS, groupe et photos</li>
              <li>Options EXIF et recadrage</li>
            </ul>
          </div>
        </div>
        {p.error && <p className="error">{p.error}</p>}
        <div className="dialog-actions">
          <button ref={stay} type="button" className="btn" disabled={p.busy} onClick={p.onClose}>Continuer la retouche</button>
          <button type="button" className="btn at-danger" disabled={p.busy} onClick={p.onConfirm}>{p.busy ? "Annulation…" : "Annuler la retouche"}</button>
        </div>
      </div>
    </div>
  );
}
