import { useEffect, useState } from "react";
import { fmt } from "../library/api";
import { atelier, type OpenJob } from "./api";

/** Ouvertures de lots en cours (homelab#475), relues toutes les 700 ms tant qu'il y en a une, sinon toutes les 15 s.
 * `onSettled(job)` : appelé une fois par tâche quand son lot arrive dans l'atelier ou qu'elle échoue (compte rendu,
 * listes à relire) ; pas pour celles déjà finies à l'ouverture de l'écran. `kick` : relire tout de suite. */
export function useJobs(onSettled?: (job: OpenJob) => void, kick = 0): OpenJob[] {
  const [jobs, setJobs] = useState<OpenJob[]>([]);
  const [seen] = useState(() => new Set<string>());
  const busy = jobs.some((j) => j.running);
  useEffect(() => {
    let live = true;
    let timer = 0;
    let first = seen.size === 0 && !kick; // premier passage : les tâches déjà finies sont connues
    const tick = async () => {
      try {
        const { jobs: list } = await atelier.jobs();
        if (!live) return;
        setJobs(list);
        for (const j of list) {
          const settled = !!j.result || j.phase === "error";
          if (settled && !seen.has(j.id)) {
            seen.add(j.id);
            if (!first) onSettled?.(j); // déjà arrivée avant l'affichage de l'écran : pas de compte rendu
          }
        }
        first = false;
        timer = window.setTimeout(tick, list.some((j) => j.running) ? 700 : 15000);
      } catch {
        if (live) timer = window.setTimeout(tick, 5000);
      }
    };
    tick();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kick, busy]);
  return jobs;
}

const PHASE: Record<OpenJob["phase"], string> = {
  waiting: "En attente",
  check: "Vérification des images",
  move: "Déplacement dans l'atelier",
  dates: "Lecture des dates de prise de vue",
  thumbs: "Préparation des miniatures",
  done: "Terminé",
  error: "Échec",
};

/** Barre de progression d'une ouverture : étape, n / total. */
export function JobBar({ job }: { job: OpenJob }) {
  const pct = job.total ? Math.round((job.done / job.total) * 100) : null;
  return (
    <div className="at-job" role="progressbar" aria-label={PHASE[job.phase]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
      <div className="at-job-text">
        <span>{PHASE[job.phase]}</span>
        <span className="at-meta">{job.total ? `${fmt(job.done)} / ${fmt(job.total)}` : "…"}</span>
      </div>
      <div className={`at-job-track${pct === null ? " busy" : ""}`}>
        <div className="at-job-fill" style={{ width: pct === null ? undefined : `${pct}%` }} />
      </div>
    </div>
  );
}
