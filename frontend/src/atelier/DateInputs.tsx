import { groupDate } from "./api";

/** Champs année, mois, jour d'une date partielle, tels que `dateFields` les rend ; vides si inconnus. */
export type DateValue = [string, string, string];

/** Saisie qui n'est pas une date : quelque chose est écrit, sans une année au moins. */
export const badDate = (v: DateValue) => !groupDate(...v) && v.some((s) => s.trim());

/** Jour, mois, année, tous facultatifs. `ghost` : date héritée, montrée en attendant une saisie. */
export function DateInputs(p: { value: DateValue; onChange: (v: DateValue) => void; ghost?: DateValue; disabled?: boolean }) {
  const field = (i: 0 | 1 | 2, name: string, width: number) => (
    <input
      className="at-input"
      style={{ width }}
      inputMode="numeric"
      aria-label={name}
      placeholder={p.ghost?.[i] || name.toLowerCase()}
      value={p.value[i]}
      disabled={p.disabled}
      onChange={(e) => p.onChange(p.value.map((v, k) => (k === i ? e.target.value : v)) as DateValue)}
    />
  );
  return (
    <>
      {field(2, "Jour", 64)}
      {field(1, "Mois", 68)}
      {field(0, "Année", 84)}
    </>
  );
}
