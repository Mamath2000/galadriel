import { useEffect, useState } from "react";
import { href } from "../router";
import { atelier, KIND_LABEL, type LotKind, type LotSummary } from "./api";
import "./atelier.css";

/** Ce que change le profil d'un lot, en une carte (maquette 12). */
const KIND_CARD: Record<LotKind, { sub: string; points: string[] }> = {
  scans: {
    sub: "Tirages, diapositives, négatifs photographiés ou scannés.",
    points: ["Recadrage automatique sur les bords", "EXIF d'origine effacé, date du groupe", "Ordre choisi à la main"],
  },
  phone: {
    sub: "Photos prises avec l'appareil : leur date, leur heure et leur GPS sont fiables.",
    points: [
      "Photo entière, pas de recadrage automatique",
      "EXIF d'origine conservé, GPS de la photo prioritaire",
      "Ordre par date de prise de vue · export sans ré-encodage",
    ],
  },
};

/** À la première ouverture d'un lot, demande son profil avant d'afficher Trier ou Retoucher (homelab#481) : rien ne
 * se calcule (recadrage automatique…) tant qu'il n'est pas choisi. */
export function KindGate({ id, children }: { id: string; children: React.ReactNode }) {
  const [lot, setLot] = useState<LotSummary | null | undefined>(undefined); // null : introuvable, l'écran le dira
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    atelier
      .lots()
      .then((r) => setLot(r.lots.find((l) => l.id === id) ?? null))
      .catch(() => setLot(null));
  }, [id]);

  if (lot === undefined) return null;
  if (lot === null || lot.kind_chosen) return <>{children}</>;

  const choose = async (kind: LotKind) => {
    setBusy(true);
    setError(null);
    try {
      setLot((await atelier.setLotKind(id, kind)).lot);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="crumb">
            <a href={href({ name: "atelier" })}>Atelier</a>
          </div>
          <h1>{lot.name}</h1>
          <div className="sub">Qu'importez-vous dans ce lot ? Modifiable ensuite depuis la liste des lots.</div>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="at-natures">
        {(Object.keys(KIND_LABEL) as LotKind[]).map((k) => (
          <button key={k} className="at-nature" disabled={busy} onClick={() => choose(k)}>
            <span className="at-nature-body">
              <span className="at-nature-name">{KIND_LABEL[k]}</span>
              <span className="at-nature-sub">{KIND_CARD[k].sub}</span>
              <ul>
                {KIND_CARD[k].points.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </span>
          </button>
        ))}
      </div>
    </main>
  );
}
