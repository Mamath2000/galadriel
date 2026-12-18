import { useEffect, useState } from "react";
import { fmt } from "../library/api";
import { href, type Route } from "../router";
import { atelier, isDone } from "./api";
import { rememberedLot } from "./Mosaic";

export type Step = "lots" | "sort" | "edit" | "group";

/** Étapes de l'atelier : 1 Lots, 2 Trier et grouper, 3 Retoucher, 4 Groupes. `lotId` : lot en cours (étapes 2 et 3) ;
 * `version` : recharger les compteurs. */
export function Steps({ current, lotId, version = 0 }: { current: Step; lotId?: string; version?: number }) {
  const [c, setC] = useState<{ lots: number; todo: number; done: number } | null>(null);
  // Hors d'un lot (Groupes) : Trier et Retoucher mènent au dernier lot traité, s'il est encore là.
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
          done: p.groups.filter(isDone).length,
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
    { key: "group", label: "Groupes", route: { name: "atelier-group" }, meta: c ? (c.done ? `${fmt(c.done)} validé${c.done > 1 ? "s" : ""}` : "aucun validé") : undefined, title: "Compléter, fusionner et exporter les groupes validés" },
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
