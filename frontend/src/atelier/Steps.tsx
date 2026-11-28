import { useEffect, useState } from "react";
import { fmt, photos } from "../library/api";
import { href } from "../router";
import { atelier } from "./api";

/** Étapes de l'atelier ; `version` : recharger les compteurs. */
export function Steps({
  current,
  version = 0,
  lotId,
  n,
}: {
  current: "check" | "sense" | "edit" | "group" | "export";
  version?: number;
  lotId?: string;
  n?: number;
}) {
  const [c, setC] = useState<{ todo: number; ungrouped: number; groups: number; grouped: number } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([atelier.lots(), atelier.plan()])
      .then(([l, p]) => {
        if (!live) return;
        setC({
          todo: l.lots.reduce((n, x) => n + x.todo, 0),
          ungrouped: l.lots.reduce((n, x) => n + x.ungrouped, 0),
          groups: p.groups.length,
          grouped: p.groups.reduce((n, g) => n + g.photos.length, 0),
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [version]);

  return (
    <nav className="at-steps" aria-label="Étapes de l'atelier">
      <a className="at-step" href={lotId ? href({ name: "atelier-lot", id: lotId, n }) : href({ name: "atelier" })} aria-current={current === "check" ? "page" : undefined}>
        <span className="num">1</span>Vérifier
        {c && <span className="at-meta">{c.todo ? `${fmt(c.todo)} à vérifier` : "tout est vérifié"}</span>}
      </a>
      <span className="at-chevron" aria-hidden="true">›</span>
      <a className="at-step" href={lotId ? href({ name: "atelier-sense", id: lotId, n }) : href({ name: "atelier" })} aria-current={current === "sense" ? "page" : undefined}>
        <span className="num">2</span>Sens
      </a>
      <span className="at-chevron" aria-hidden="true">›</span>
      <a className="at-step" href={lotId ? href({ name: "atelier-edit", id: lotId, n }) : href({ name: "atelier" })} aria-current={current === "edit" ? "page" : undefined}>
        <span className="num">3</span>Recadrage et tags
      </a>
      <span className="at-chevron" aria-hidden="true">›</span>
      <a className="at-step" href={href({ name: "atelier-group" })} aria-current={current === "group" ? "page" : undefined}>
        <span className="num">4</span>Regrouper
        {c && <span className="at-meta">{c.ungrouped ? `${fmt(c.ungrouped)} sans groupe` : "tout est regroupé"}</span>}
      </a>
      <span className="at-chevron" aria-hidden="true">›</span>
      <a className="at-step" href={href({ name: "atelier-export" })} aria-current={current === "export" ? "page" : undefined}>
        <span className="num">5</span>Exporter
        {c && <span className="at-meta">{c.groups ? `${fmt(c.groups)} groupe(s), ${photos(c.grouped).toLowerCase()}` : "aucun groupe"}</span>}
      </a>
    </nav>
  );
}
