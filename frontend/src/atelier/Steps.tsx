import { useEffect, useState } from "react";
import { fmt } from "../library/api";
import { href, type Route } from "../router";
import { atelier } from "./api";

export type Step = "lots" | "sort" | "edit" | "group" | "export";

/** Étapes de l'atelier : 1 Lots, 2 Trier, 3 Retoucher, 4 Regrouper, 5 Exporter. `lotId` : lot en cours (étapes 2 et 3) ;
 * `version` : recharger les compteurs. */
export function Steps({ current, lotId, version = 0 }: { current: Step; lotId?: string; version?: number }) {
  const [c, setC] = useState<{ lots: number; todo: number; ungrouped: number; groups: number; ready: number } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([atelier.lots(), atelier.plan()])
      .then(([l, p]) => {
        if (!live) return;
        setC({
          lots: l.lots.length,
          todo: l.lots.reduce((n, x) => n + x.todo, 0),
          ungrouped: l.lots.reduce((n, x) => n + x.ungrouped, 0),
          groups: p.groups.length,
          ready: p.groups.filter((g) => g.photos.length > 0 && g.unchecked === 0).length,
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [version]);

  const steps: { key: Step; label: string; route?: Route; meta?: string }[] = [
    { key: "lots", label: "Lots", route: { name: "atelier" }, meta: c ? (c.lots ? `${fmt(c.lots)} en cours` : "aucun lot") : undefined },
    { key: "sort", label: "Trier", route: lotId ? { name: "atelier-lot", id: lotId } : undefined },
    { key: "edit", label: "Retoucher", route: lotId ? { name: "atelier-edit", id: lotId } : undefined, meta: c?.todo ? `${fmt(c.todo)} à valider` : undefined },
    { key: "group", label: "Regrouper", route: { name: "atelier-group" }, meta: c ? (c.ungrouped ? `${fmt(c.ungrouped)} sans groupe` : "tout est regroupé") : undefined },
    { key: "export", label: "Exporter", route: { name: "atelier-export" }, meta: c ? (c.ready ? `${fmt(c.ready)} groupe(s) prêt(s)` : "aucun groupe prêt") : undefined },
  ];

  return (
    <nav className="at-steps" aria-label="Étapes de l'atelier">
      {steps.map((s, i) => {
        const body = (
          <>
            <span className="num">{i + 1}</span>
            {s.label}
            {s.meta && <span className="at-meta">{s.meta}</span>}
          </>
        );
        return (
          <span key={s.key} className="at-step-wrap">
            {i > 0 && <span className="at-chevron" aria-hidden="true">›</span>}
            {s.route ? (
              <a className="at-step" href={href(s.route)} aria-current={current === s.key ? "page" : undefined}>{body}</a>
            ) : (
              <span className="at-step disabled" title="Choisissez d'abord un lot">{body}</span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
