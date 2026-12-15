/** Marque de l'application ; `badge` distingue la console d'une instance. */
export function Brand({ badge, size = 22 }: { badge?: string; size?: number }) {
  return (
    <>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="var(--accent)" strokeWidth="1.6" />
        <circle cx="12" cy="12" r="3" fill="var(--accent)" />
      </svg>
      Galadriel
      {badge && <span className="brand-badge">{badge}</span>}
    </>
  );
}
