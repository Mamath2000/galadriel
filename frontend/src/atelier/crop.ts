import type { CropRatio, Point, RetouchOptions } from "./api";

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
export function ratioValue(ratio: CropRatio, portrait: boolean, natural: [number, number]): number {
  const [a, b] = ratio === "orig" ? [Math.max(...natural), Math.min(...natural)] : ratio.split(":").map(Number);
  const r = a / (b || 1);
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

/** Les coins forment-ils un rectangle (droit ou incliné) de la proportion `ratio` (à 1 % près) ? */
export function matchesRatio(corners: Point[] | null, r: number, ratio: number, size: [number, number]): boolean {
  if (!corners) return false;
  const view = orderCorners(corners.map((c) => toView(c, r)));
  const [tl, tr, br, bl] = view.map(([u, v]) => [u * size[0], v * size[1]]);
  const dot = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[0] - a[0]) + (b[1] - a[1]) * (c[1] - a[1]);
  const len = (a: number[], b: number[]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const right = Math.abs(dot(tl, tr, bl)) < 1e-3 * len(tl, tr) * len(tl, bl) && Math.abs(dot(br, bl, tr)) < 1e-3 * len(br, bl) * len(br, tr);
  return right && Math.abs(len(tl, tr) / len(tl, bl) / ratio - 1) < 0.01;
}

/** Marge laissée à l'intérieur des bords détectés (part de la zone, de chaque côté) : le cadre ne mord pas sur le
 * fond ni sur la bordure blanche d'un tirage. */
export const INSET = 0.04;

export function insetRect(r: Rect, by: number): Rect {
  const dx = (r.right - r.left) * by;
  const dy = (r.bottom - r.top) * by;
  return { left: r.left + dx, right: r.right - dx, top: r.top + dy, bottom: r.bottom - dy };
}

/** Plus grand rectangle droit (repère affiché) contenu dans la zone délimitée par ces 4 coins : un tirage un peu penché
 * ou en perspective ne laisse alors pas dépasser ses bords dans le cadre. */
export function innerBounds(view: Point[]): Rect {
  const outer = bounds(view);
  if (view.length !== 4) return outer;
  const [tl, tr, br, bl] = orderCorners(view);
  const inner = { left: Math.max(tl[0], bl[0]), right: Math.min(tr[0], br[0]), top: Math.max(tl[1], tr[1]), bottom: Math.min(bl[1], br[1]) };
  return inner.right > inner.left && inner.bottom > inner.top ? inner : outer;
}

/** Cadre de proportion fixe, le plus grand possible dans la zone de référence (bords détectés, sinon l'image entière)
 * réduite de `inset`, dans le sens de cette zone (la proportion suit le sens de la photo) ou dans le sens `portrait`. */
export function fixedFrame(reference: Point[] | null, r: number, ratio: CropRatio, natural: [number, number], portrait?: boolean, inset = 0): Point[] | null {
  const size = viewSize(natural, r);
  const zone = reference ? innerBounds(reference.map((c) => toView(c, r))) : bounds(FULL);
  return rectToCorners(fitRect(insetRect(zone, inset), ratioValue(ratio, portrait ?? isPortrait(zone, size), natural), size), r);
}

const KNOWN_RATIOS: CropRatio[] = ["3:2", "4:3", "16:9", "1:1"];

/** Format d'une photo reconnu d'après ses coins (bords détectés ; `null` = l'image entière) : la proportion usuelle la
 * plus proche (à 6 % près), sans tenir compte du sens ; `null` si aucune ne convient. */
export function guessRatio(reference: Point[] | null, r: number, natural: [number, number]): CropRatio | null {
  const size = viewSize(natural, r);
  const [tl, tr, br, bl] = toPx(orderCorners((reference ?? FULL).map((c) => toView(c, r))), size);
  const len = (a: Px, b: Px) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const w = (len(tl, tr) + len(bl, br)) / 2;
  const h = (len(tl, bl) + len(tr, br)) / 2;
  if (!w || !h) return null;
  const v = Math.max(w, h) / Math.min(w, h);
  let best: CropRatio | null = null;
  let gap = 0.06;
  for (const k of KNOWN_RATIOS) {
    const d = Math.abs(v / ratioValue(k, false, natural) - 1);
    if (d < gap) [best, gap] = [k, d];
  }
  return best;
}

/** Cadre de départ d'une photo selon les options de son groupe (homelab#488). `edges` : bords détectés, null si on n'en
 * cherche pas ou si rien n'est trouvé ; le cadre fixe se pose alors sur l'image entière. Sans format choisi : celui
 * reconnu dans les bords, sinon la proportion de la photo. `natural` null : taille encore inconnue, admise seulement
 * quand elle ne sert pas (`startNeedsSize`). */
export function startFrame(o: RetouchOptions, edges: Point[] | null, r: number, natural: [number, number] | null): { crop_ratio: CropRatio | null; corners: Point[] | null } {
  if (o.crop === "free") return { crop_ratio: null, corners: edges };
  if (!natural) return { crop_ratio: o.ratio ?? "orig", corners: null };
  const ratio = o.ratio ?? (edges && (guessRatio(edges, r, natural) ?? guessRatio(null, r, natural))) ?? "orig";
  return { crop_ratio: ratio, corners: fixedFrame(edges, r, ratio, natural, undefined, edges ? INSET : 0) };
}

/** Faut-il la taille de l'image pour poser le cadre de départ ? Non s'il s'agit de l'image entière. */
export const startNeedsSize = (o: RetouchOptions) => o.detect || (o.crop === "fixed" && o.ratio !== null);

/** Sens d'un cadre (en pixels affichés), droit ou incliné. */
export function framePortrait(corners: Point[] | null, r: number, natural: [number, number]): boolean {
  if (!corners) return isPortrait(bounds(FULL), viewSize(natural, r));
  const f = toFrame(corners.map((c) => toView(c, r)), viewSize(natural, r));
  return f.h > f.w;
}

/** Le cadre est-il de la proportion `ratio`, dans un sens ou dans l'autre ? */
export function hasRatio(corners: Point[] | null, r: number, ratio: CropRatio, natural: [number, number]): boolean {
  const size = viewSize(natural, r);
  return matchesRatio(corners, r, ratioValue(ratio, false, natural), size) || matchesRatio(corners, r, ratioValue(ratio, true, natural), size);
}

/** Coins remis dans l'ordre HG, HD, BD, BG (sens horaire à l'écran, en partant du coin le plus en haut à gauche). */
export function orderCorners(points: Point[]): Point[] {
  const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
  const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
  const sorted = [...points].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  const start = sorted.reduce((best, p, i) => (p[0] + p[1] < sorted[best][0] + sorted[best][1] ? i : best), 0);
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/* --- cadre incliné (Maj + molette) : calculs en pixels de l'image affichée --- */

type Px = [number, number];

const toPx = (pts: Point[], [dw, dh]: [number, number]): Px[] => pts.map(([u, v]) => [u * dw, v * dh]);
const fromPx = (pts: Px[], [dw, dh]: [number, number]): Point[] => pts.map(([x, y]) => [x / dw, y / dh]);
const center = (pts: Px[]): Px => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];

/** Rectangle du cadre fixe, éventuellement incliné : centre, largeur, hauteur (pixels affichés), angle (radians). */
export interface Frame {
  cx: number;
  cy: number;
  w: number;
  h: number;
  a: number;
}

/** Cadre à partir de ses coins affichés (0..1). */
export function toFrame(view: Point[], size: [number, number]): Frame {
  const [tl, tr, br, bl] = toPx(orderCorners(view), size);
  const [cx, cy] = center([tl, tr, br, bl]);
  const len = (a: Px, b: Px) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  return {
    cx,
    cy,
    w: (len(tl, tr) + len(bl, br)) / 2,
    h: (len(tl, bl) + len(tr, br)) / 2,
    a: Math.atan2(tr[1] - tl[1], tr[0] - tl[0]),
  };
}

/** Coins affichés (0..1) d'un cadre, dans l'ordre HG HD BD BG du cadre. */
export function frameView(f: Frame, size: [number, number]): Point[] {
  const [c, s] = [Math.cos(f.a), Math.sin(f.a)];
  const at = (x: number, y: number): Px => [f.cx + x * c - y * s, f.cy + x * s + y * c];
  const [w, h] = [f.w / 2, f.h / 2];
  return fromPx([at(-w, -h), at(w, -h), at(w, h), at(-w, h)], size);
}

export const insideImage = (view: Point[]) => view.every(([u, v]) => u >= -1e-6 && u <= 1 + 1e-6 && v >= -1e-6 && v <= 1 + 1e-6);

/** Plus grand facteur (≤ 1) qui garde les points, réduits autour de leur centre, dans l'image. */
function fitScale(pts: Px[], [dw, dh]: [number, number]): number {
  const [cx, cy] = center(pts);
  let k = 1;
  for (const [x, y] of pts) {
    const [ox, oy] = [x - cx, y - cy];
    if (ox > 0) k = Math.min(k, (dw - cx) / ox);
    if (ox < 0) k = Math.min(k, cx / -ox);
    if (oy > 0) k = Math.min(k, (dh - cy) / oy);
    if (oy < 0) k = Math.min(k, cy / -oy);
  }
  return Math.max(0, k);
}

/** Points affichés tournés de `angle` (radians) autour de leur centre, réduits au besoin pour rester dans l'image. */
export function rotateView(view: Point[], angle: number, size: [number, number]): Point[] {
  const pts = toPx(view, size);
  const [cx, cy] = center(pts);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turned: Px[] = pts.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
  const k = fitScale(turned, size);
  return fromPx(turned.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]), size);
}

/** Inclinaison d'un cadre en degrés (bord du haut), entre -45 et 45. */
export function tilt(corners: Point[] | null, r: number, natural: [number, number]): number {
  if (!corners) return 0;
  const f = toFrame(corners.map((c) => toView(c, r)), viewSize(natural, r));
  return (f.a * 180) / Math.PI;
}

/** Cadre remis droit (inclinaison annulée autour de son centre), réduit au besoin pour rester dans l'image. */
export function straighten(corners: Point[], r: number, natural: [number, number]): Point[] {
  const size = viewSize(natural, r);
  const view = corners.map((c) => toView(c, r));
  const a = toFrame(view, size).a;
  return orderCorners(rotateView(view, -a, size).map(([u, v]) => fromView([clamp(u), clamp(v)], r)));
}
