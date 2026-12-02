/** Galerie ouverte par un lien secret, sans compte : ouverture, mot de passe, réouverture quand elle expire. */
import { useCallback, useEffect, useRef, useState } from "react";
import { SHARE_UNAUTHORIZED } from "../auth/http";
import { OpenError, shares, type PublicShare } from "../shares/api";
import { Gallery } from "./Gallery";
import "../auth/auth.css";

type Phase = { name: "opening" } | { name: "password" } | { name: "failed" } | { name: "open"; info: PublicShare };

const REOPEN_GUARD_MS = 10_000;

export function ShareLinkGallery({ token }: { token: string }) {
  const [phase, setPhase] = useState<Phase>({ name: "opening" });
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const openedAt = useRef(0);

  const open = useCallback(
    async (pwd?: string) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setError(null);
      try {
        const info = await shares.openLink(token, pwd);
        openedAt.current = Date.now();
        setPassword("");
        setPhase({ name: "open", info });
      } catch (e) {
        const code = (e as Error).message;
        const wait = e instanceof OpenError ? e.retryAfter : null;
        if (code === "password_required") setPhase({ name: "password" });
        else if (code === "too_many_attempts") {
          setError(`Trop d'essais. Réessayez dans ${wait ? delay(wait) : "quelques minutes"}.`);
          setPhase((p) => (p.name === "password" ? p : { name: "failed" }));
        } else if (code === "invalid_link" && pwd !== undefined) {
          // le serveur ne distingue pas un mauvais mot de passe d'un lien devenu invalide
          setError("Mot de passe incorrect, ou lien qui n'est plus valable.");
        } else {
          setError(code === "invalid_link" ? "Ce lien n'est pas valable : il a peut-être expiré ou été révoqué." : `Ouverture impossible : ${code}`);
          setPhase({ name: "failed" });
        }
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [token],
  );

  useEffect(() => void open(), [open]);

  // L'ouverture ne vaut que quelques heures : on la renouvelle avec le jeton de l'adresse.
  useEffect(() => {
    const expired = () => {
      if (pending.current) return;
      if (Date.now() - openedAt.current < REOPEN_GUARD_MS) {
        setError("Le navigateur n'a pas gardé l'accès au partage : vérifiez que les cookies sont autorisés.");
        setPhase({ name: "failed" });
        return;
      }
      setPhase({ name: "opening" });
      void open();
    };
    addEventListener(SHARE_UNAUTHORIZED, expired);
    return () => removeEventListener(SHARE_UNAUTHORIZED, expired);
  }, [open]);

  if (phase.name === "open") return <Gallery info={phase.info} base={`#/partage/${token}`} />;
  if (phase.name === "opening") return <div className="auth-screen" role="status">Ouverture du partage…</div>;
  return (
    <div className="auth-screen">
      <form
        className="auth-card"
        onSubmit={(e) => {
          e.preventDefault();
          void open(phase.name === "password" ? password : undefined);
        }}
      >
        <h1>{phase.name === "password" ? "Partage protégé" : "Partage indisponible"}</h1>
        {phase.name === "password" && (
          <label className="field">
            Mot de passe
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy || (phase.name === "password" && !password)}>
          {phase.name === "password" ? "Ouvrir" : "Réessayer"}
        </button>
      </form>
    </div>
  );
}

const delay = (s: number) => (s < 90 ? `${s} secondes` : `${Math.ceil(s / 60)} minutes`);
