import { useEffect, useState } from "react";
import { fmt } from "../library/api";
import { href, type Route } from "../router";
import { atelier } from "./api";
import { rememberedLot } from "./Mosaic";

export type Step = "lots" | "sort" | "edit" | "group" | "export";

/** Étapes de l'atelier : 1 Lots, 2 Trier et grouper, 3 Retoucher, 4 Regrouper, 5 Exporter. `lotId` : lot en cours (étapes 2 et 3) ;
 * `version` : recharger les compteurs. */
export function Steps({ current, lotId, version = 0 }: { current: Step; lotId?: string; version?: number }) {
  const [c, setC] = useState<{ lots: number; todo: number; ungrouped: number; groups: number; ready: number } | null>(null);
  // Hors d'un lot (Regrouper, Exporter…) : Trier et Retoucher mènent au dernier lot traité, s'il est encore là.
  const [lot, setLot] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([atelier.lots(), atelier.plan()])
      .then(([l, p]) => {
        if (!live) return;
        const want = lotId ?? rememberedLot();
        const found = l.lots.find((x) => x.id === want);
        setLot(found ? { id: found.id, name: found.name } : null);
        setC({
          lots: l.lots.length,
          todo: l.lots.reduce((n, x) => n + x.todo, 0),
          ungrouped: l.lots.reduce((n, x) => n + x.ungrouped, 0),
          groups: p.groups.length,
          ready: p.groups.filter((g) => g.photos.length > 0 && g.unchecked === 0 && g.blocked.length === 0).length,
        });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [version, lotId]);
  const target = lotId ?? lot?.id;
  const other = !lotId && lot ? ` (lot « ${lot.name} »)` : "";

  const steps: { key: Step; label: string; route?: Route; meta?: string; title?: string }[] = [
    { key: "lots", label: "Lots", route: { name: "atelier" }, meta: c ? (c.lots ? `${fmt(c.lots)} en cours` : "aucun lot") : undefined },
    { key: "sort", label: "Trier et grouper", route: target ? { name: "atelier-lot", id: target } : undefined, title: `Sens, ordre, groupes, mise de côté${other}` },
    { key: "edit", label: "Retoucher", route: target ? { name: "atelier-edit", id: target } : undefined, meta: c?.todo ? `${fmt(c.todo)} à valider` : undefined, title: `Cadre, couleurs, tags${other}` },
    { key: "group", label: "Regrouper", route: { name: "atelier-group" }, meta: c ? (c.ungrouped ? `${fmt(c.ungrouped)} au groupe de départ` : "tout est regroupé") : undefined },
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
              <a className="at-step" href={href(s.route)} title={s.title} aria-current={current === s.key ? "page" : undefined}>{body}</a>
            ) : (
              <span className="at-step disabled" title="Choisissez d'abord un lot">{body}</span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
