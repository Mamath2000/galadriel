const UNITS = ["o", "ko", "Mo", "Go", "To", "Po"];

/** Taille en unités décimales, comme les fabricants de disques : « 14,7 Go ». */
export function bytes(n: number): string {
  let i = 0;
  while (n >= 999.5 && i < UNITS.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n.toLocaleString("fr-FR", { maximumFractionDigits: i > 1 && n < 100 ? 1 : 0 })} ${UNITS[i]}`;
}

export const count = (n: number) => n.toLocaleString("fr-FR");

/** Date UTC du serveur (sans fuseau), à l'heure locale. */
export const when = (iso: string) => new Date(iso + "Z").toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

/** Identifiant proposé d'après le nom : « Famille Martin » → « famille-martin ». */
export const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 32)
    .replace(/^-+|-+$/g, "");
