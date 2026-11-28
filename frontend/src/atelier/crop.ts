import type { CropRatio, Point } from "./api";

/** Géométrie du recadrage. Les coins sont enregistrés dans le repère de l'original (0..1, HG HD BD BG) ; l'écran
 * travaille dans le repère affiché, après la rotation horaire `r` (0, 90, 180, 270). */

export const FULL: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Point de l'original (x, y) → point affiché après une rotation horaire de `r` degrés. */
export function toView([x, y]: Point, r: number): Point {
  if (r === 90) return [1 - y, x];
  if (r === 180) return [1 - x, 1 - y];
  if (r === 270) return [y, 1 - x];
  return [x, y];
}

/** Point affiché → point de l'original (inverse de `toView`). */
export function fromView([u, v]: Point, r: number): Point {
  if (r === 90) return [v, 1 - u];
  if (r === 180) return [1 - u, 1 - v];
  if (r === 270) return [1 - v, u];
  return [u, v];
}

export const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function bounds(points: Point[]): Rect {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export const isFull = (cs: Point[]) => cs.every(([x, y], i) => Math.abs(x - FULL[i][0]) < 1e-6 && Math.abs(y - FULL[i][1]) < 1e-6);

/** Taille de l'image affichée (après rotation) à partir de sa taille d'origine. */
export function viewSize([w, h]: [number, number], r: number): [number, number] {
  return r % 180 ? [h, w] : [w, h];
}

/** Rectangle affiché → coins de l'original, dans l'ordre HG HD BD BG (un quart de tour garde un rectangle droit). */
export function rectToCorners(rect: Rect, r: number): Point[] | null {
  const pts = [
    [rect.left, rect.top],
    [rect.right, rect.top],
    [rect.right, rect.bottom],
    [rect.left, rect.bottom],
  ].map((p) => fromView(p as Point, r));
  const b = bounds(pts);
  const out: Point[] = [[b.left, b.top], [b.right, b.top], [b.right, b.bottom], [b.left, b.bottom]];
  return isFull(out) ? null : out;
}

/** Proportion largeur / hauteur d'un cadre `1:1`, `4:3`… dans le sens demandé. */
export function ratioValue(ratio: CropRatio, portrait: boolean): number {
  const [a, b] = ratio.split(":").map(Number);
  const r = a / b;
  return portrait && r !== 1 ? 1 / r : r;
}

/** Plus grand rectangle de proportion `ratio` (en pixels affichés) centré dans `within`. */
export function fitRect(within: Rect, ratio: number, [dw, dh]: [number, number]): Rect {
  const w = (within.right - within.left) * dw;
  const h = (within.bottom - within.top) * dh;
  const [fw, fh] = w / h > ratio ? [h * ratio, h] : [w, w / ratio];
  const cx = (within.left + within.right) / 2;
  const cy = (within.top + within.bottom) / 2;
  return { left: cx - fw / dw / 2, right: cx + fw / dw / 2, top: cy - fh / dh / 2, bottom: cy + fh / dh / 2 };
}

/** Sens d'une zone affichée : portrait si elle est plus haute que large (en pixels). */
export function isPortrait(rect: Rect, [dw, dh]: [number, number]): boolean {
  return (rect.bottom - rect.top) * dh > (rect.right - rect.left) * dw;
}

/** Les coins forment-ils un rectangle droit de la proportion `ratio` (à 1 % près) ? */
export function matchesRatio(corners: Point[] | null, r: number, ratio: number, size: [number, number]): boolean {
  if (!corners) return false;
  const view = corners.map((c) => toView(c, r));
  const b = bounds(view);
  const straight = view.every(([u, v]) => (Math.abs(u - b.left) < 1e-4 || Math.abs(u - b.right) < 1e-4) && (Math.abs(v - b.top) < 1e-4 || Math.abs(v - b.bottom) < 1e-4));
  const aspect = ((b.right - b.left) * size[0]) / ((b.bottom - b.top) * size[1]);
  return straight && Math.abs(aspect / ratio - 1) < 0.01;
}

/** Marge laissée à l'intérieur des bords détectés (part de la zone, de chaque côté) : le cadre ne mord pas sur le
 * fond ni sur la bordure blanche d'un tirage. */
export const INSET = 0.04;

export function insetRect(r: Rect, by: number): Rect {
  const dx = (r.right - r.left) * by;
  const dy = (r.bottom - r.top) * by;
  return { left: r.left + dx, right: r.right - dx, top: r.top + dy, bottom: r.bottom - dy };
}

/** Cadre de proportion fixe, le plus grand possible dans la zone de référence (bords détectés, sinon l'image entière)
 * réduite de `inset`, dans le sens de cette zone (la proportion suit le sens de la photo) ou dans le sens `portrait`. */
export function fixedFrame(reference: Point[] | null, r: number, ratio: CropRatio, natural: [number, number], portrait?: boolean, inset = 0): Point[] | null {
  const size = viewSize(natural, r);
  const zone = bounds((reference ?? FULL).map((c) => toView(c, r)));
  return rectToCorners(fitRect(insetRect(zone, inset), ratioValue(ratio, portrait ?? isPortrait(zone, size)), size), r);
}

/** Zone affichée d'un cadre (pour le reprendre sur la photo suivante). */
export function viewRect(corners: Point[] | null, r: number): Rect {
  return bounds((corners ?? FULL).map((c) => toView(c, r)));
}

/** Cadre de proportion fixe placé comme un cadre précédent (`zone`, repère affiché), dans le sens `portrait`. */
export function frameAt(zone: Rect, r: number, ratio: CropRatio, natural: [number, number], portrait: boolean): Point[] | null {
  return rectToCorners(fitRect(zone, ratioValue(ratio, portrait), viewSize(natural, r)), r);
}

/** Sens d'un cadre (en pixels affichés). */
export function framePortrait(corners: Point[] | null, r: number, natural: [number, number]): boolean {
  return isPortrait(bounds((corners ?? FULL).map((c) => toView(c, r))), viewSize(natural, r));
}

/** Le cadre est-il de la proportion `ratio`, dans un sens ou dans l'autre ? */
export function hasRatio(corners: Point[] | null, r: number, ratio: CropRatio, natural: [number, number]): boolean {
  const size = viewSize(natural, r);
  return matchesRatio(corners, r, ratioValue(ratio, false), size) || matchesRatio(corners, r, ratioValue(ratio, true), size);
}
