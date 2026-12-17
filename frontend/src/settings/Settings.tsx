import { useAuth } from "../auth/AuthProvider";
import { Accounts } from "../auth/Accounts";
import { href } from "../router";
import { Phones } from "./Phones";
import "./settings.css";

type Section = "accounts" | "phone";
const SECTIONS: { name: Section; label: string; what: string; owner: boolean }[] = [
  { name: "accounts", label: "Utilisateurs", what: "Comptes et rôles", owner: true },
  { name: "phone", label: "Téléphones", what: "Synchro des scans", owner: false },
];

/** Réglages de la photothèque : le menu des sections à gauche, la section à droite. Un opérateur n'a que ses téléphones. */
export function Settings({ section }: { section: Section }) {
  const { isOwner, instance } = useAuth();
  const current = SECTIONS.find((s) => s.name === section)!;
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="crumb">Réglages{instance ? ` de ${instance}` : ""}</div>
          <h1>{current.label}</h1>
        </div>
      </div>
      <div className="st-layout">
        <nav className="st-nav" aria-label="Sections des réglages">
          {SECTIONS.filter((s) => isOwner || !s.owner).map((s) => (
            <a key={s.name} href={href({ name: s.name })} aria-current={s.name === section ? "page" : undefined}>
              <strong>{s.label}</strong>
              <span>{s.what}</span>
            </a>
          ))}
        </nav>
        <div className="st-body">{section === "accounts" ? <Accounts /> : <Phones />}</div>
      </div>
    </main>
  );
}
