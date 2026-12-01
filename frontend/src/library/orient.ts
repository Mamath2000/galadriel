/** Rotation et miroir d'une photo de la bibliothèque : une orientation « relative », comme l'attend l'API
 * (`rotate` horaire, puis `flip` horizontal). Les pixels ne bougent pas : le serveur écrit l'orientation EXIF. */
export type Turn = 0 | 90 | 180 | 270;
export interface Orient {
  r: Turn;
  f: boolean;
}

export const IDENTITY: Orient = { r: 0, f: false };

const wrap = (n: number): Turn => ((((n % 360) + 360) % 360) as Turn);

/** Quart de tour (ou demi-tour) de l'image affichée, `deg` > 0 : sens horaire. Après un miroir, tourner dans le sens
 * horaire revient à tourner dans l'autre sens avant le miroir. */
export function turn(o: Orient, deg: number): Orient {
  return { r: wrap(o.f ? o.r - deg : o.r + deg), f: o.f };
}

export function mirrorH(o: Orient): Orient {
  return { r: o.r, f: !o.f };
}

/** Miroir vertical = miroir horizontal puis demi-tour. */
export function mirrorV(o: Orient): Orient {
  return turn(mirrorH(o), 180);
}

export const isIdentity = (o: Orient) => o.r === 0 && !o.f;

export const sideways = (o: Orient) => o.r === 90 || o.r === 270;

/** Transformation CSS d'une image centrée : la rotation d'abord, puis le miroir. */
export function css(o: Orient): string {
  return `${o.f ? "scaleX(-1) " : ""}rotate(${o.r}deg)`;
}
