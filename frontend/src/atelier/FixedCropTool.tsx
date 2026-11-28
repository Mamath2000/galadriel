import { useCallback, useEffect, useRef, useState } from "react";
import type { CropRatio, Point } from "./api";
import { fromView, toView } from "./CropTool";
import { CropTool } from "./CropTool";

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type Drag = { mode: "move" | "resize"; pointer: Point; rect: Rect; id: number };
const FULL: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const valueOf = (ratio: CropRatio) => {
  const [w, h] = ratio.split(":").map(Number);
  return w / h;
};

function bounds(points: Point[]): Rect {
  return {
    left: Math.min(...points.map(([x]) => x)),
    top: Math.min(...points.map(([, y]) => y)),
    right: Math.max(...points.map(([x]) => x)),
    bottom: Math.max(...points.map(([, y]) => y)),
  };
}

function isConvexPolygon(points: Point[]): boolean {
  let orientation = 0;
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const [cx, cy] = points[(i + 2) % points.length];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(cross) < 1e-8) continue;
    const direction = Math.sign(cross);
    if (orientation && direction !== orientation) return false;
    orientation = direction;
  }
  return orientation !== 0;
}

function rectPoints(rect: Rect): Point[] {
  return [[rect.left, rect.top], [rect.right, rect.top], [rect.right, rect.bottom], [rect.left, rect.bottom]];
}

function containsPoint(point: Point, polygon: Point[]): boolean {
  let orientation = 0;
  for (let i = 0; i < polygon.length; i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[(i + 1) % polygon.length];
    const cross = (bx - ax) * (point[1] - ay) - (by - ay) * (point[0] - ax);
    if (Math.abs(cross) < 1e-8) continue;
    const direction = Math.sign(cross);
    if (orientation && direction !== orientation) return false;
    orientation = direction;
  }
  return true;
}

function rectInside(rect: Rect, polygon: Point[]): boolean {
  return rectPoints(rect).every((point) => containsPoint(point, polygon));
}

function fitInsidePolygon(rect: Rect, polygon: Point[]): Rect {
  if (!isConvexPolygon(polygon)) return rect;
  const box = bounds(polygon);
  let width = rect.right - rect.left;
  let height = rect.bottom - rect.top;
  const scale = Math.min(1, (box.right - box.left) / width, (box.bottom - box.top) / height);
  width *= scale;
  height *= scale;
  const centerX = polygon.reduce((sum, [x]) => sum + x, 0) / polygon.length;
  const centerY = polygon.reduce((sum, [, y]) => sum + y, 0) / polygon.length;
  for (let i = 0; i < 64; i++) {
    const left = Math.min(box.right - width, Math.max(box.left, centerX - width / 2));
    const top = Math.min(box.bottom - height, Math.max(box.top, centerY - height / 2));
    const candidate = { left, top, right: left + width, bottom: top + height };
    if (rectInside(candidate, polygon)) return candidate;
    width *= 0.9;
    height *= 0.9;
  }
  const left = Math.min(box.right - width, Math.max(box.left, centerX - width / 2));
  const top = Math.min(box.bottom - height, Math.max(box.top, centerY - height / 2));
  return { left, top, right: left + width, bottom: top + height };
}

function interpolateRect(start: Rect, end: Rect, amount: number): Rect {
  return {
    left: start.left + (end.left - start.left) * amount,
    top: start.top + (end.top - start.top) * amount,
    right: start.right + (end.right - start.right) * amount,
    bottom: start.bottom + (end.bottom - start.bottom) * amount,
  };
}

function constrainRect(start: Rect, end: Rect, polygon: Point[]): Rect {
  if (!isConvexPolygon(polygon) || rectInside(end, polygon)) return end;
  let low = 0;
  let high = 1;
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (rectInside(interpolateRect(start, end, middle), polygon)) low = middle;
    else high = middle;
  }
  return interpolateRect(start, end, low);
}

function fitRatio(rect: Rect, ratio: number, width: number, height: number): Rect {
  let w = Math.max(0, rect.right - rect.left) * width;
  let h = Math.max(0, rect.bottom - rect.top) * height;
  if (!w || !h) {
    w = Math.min(width, height * ratio);
    h = w / ratio;
  } else if (w / h > ratio) {
    w = h * ratio;
  } else {
    h = w / ratio;
  }
  const rw = w / width;
  const rh = h / height;
  const left = Math.min(1 - rw, Math.max(0, (rect.left + rect.right - rw) / 2));
  const top = Math.min(1 - rh, Math.max(0, (rect.top + rect.bottom - rh) / 2));
  return { left, top, right: left + rw, bottom: top + rh };
}

function cornersForRect(rect: Rect, rotate: number): Point[] {
  const viewCorners: Point[] = [
    [rect.left, rect.top],
    [rect.right, rect.top],
    [rect.right, rect.bottom],
    [rect.left, rect.bottom],
  ];
  const order: Record<number, number[]> = {
    0: [0, 1, 2, 3],
    90: [3, 0, 1, 2],
    180: [2, 3, 0, 1],
    270: [1, 2, 3, 0],
  };
  const original: Point[] = [FULL[0], FULL[1], FULL[2], FULL[3]];
  viewCorners.forEach((point, i) => {
    original[order[rotate][i]] = fromView(point, rotate);
  });
  return original;
}

function moveRect(rect: Rect, [dx, dy]: Point): Rect {
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  const left = Math.min(1 - width, Math.max(0, rect.left + dx));
  const top = Math.min(1 - height, Math.max(0, rect.top + dy));
  return { left, top, right: left + width, bottom: top + height };
}

function resizeRect(rect: Rect, [x, y]: Point, ratio: number, width: number, height: number): Rect {
  const dx = Math.max(0, x - rect.left) * width;
  const dy = Math.max(0, y - rect.top) * height;
  const projectedHeight = (dx * ratio + dy) / (ratio * ratio + 1);
  const maxHeight = Math.min(((1 - rect.left) * width) / ratio, (1 - rect.top) * height);
  const minHeight = Math.min(maxHeight, (0.03 * Math.min(width, height)) / height);
  const newHeight = Math.min(maxHeight, Math.max(minHeight, projectedHeight));
  const newWidth = (newHeight * ratio) / width;
  return { ...rect, right: rect.left + newWidth, bottom: rect.top + newHeight / height };
}

function sameCorners(a: Point[] | null, b: Point[]): boolean {
  const left = a ?? FULL;
  return left.every(([x, y], i) => Math.abs(x - b[i][0]) < 1e-5 && Math.abs(y - b[i][1]) < 1e-5);
}

/** Cadre rectangulaire à proportion verrouillée, déplaçable et redimensionnable sans déformation. */
export function FixedCropTool(p: {
  src: string;
  rotate: number;
  bw: boolean;
  corners: Point[] | null;
  photoBounds: Point[] | null;
  cropRatio: CropRatio;
  onChange: (corners: Point[] | null) => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const onChange = useRef(p.onChange);
  onChange.current = p.onChange;
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null);

  const measure = useCallback(() => {
    const root = wrapper.current;
    const crop = root?.querySelector<HTMLElement>(".at-crop");
    if (!root || !crop) return;
    const host = root.getBoundingClientRect();
    const rect = crop.getBoundingClientRect();
    setBox({ left: rect.left - host.left, top: rect.top - host.top, width: rect.width, height: rect.height });
  }, []);

  useEffect(() => {
    const root = wrapper.current;
    const crop = root?.querySelector<HTMLElement>(".at-crop");
    if (!root || !crop) return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    observer.observe(crop);
    measure();
    return () => observer.disconnect();
  }, [measure, p.src, p.rotate]);

  const original = p.corners ?? FULL;
  const view = original.map((point) => toView(point, p.rotate));
  const boundary = (p.photoBounds ?? p.corners ?? FULL).map((point) => toView(point, p.rotate));
  const polygon = isConvexPolygon(boundary) ? boundary : FULL;
  const ratio = valueOf(p.cropRatio);
  const rect = box?.width && box.height
    ? fitInsidePolygon(fitRatio(bounds(view), ratio, box.width, box.height), polygon)
    : bounds(view);

  useEffect(() => {
    if (!box?.width || !box.height) return;
    const next = cornersForRect(rect, p.rotate);
    if (!sameCorners(p.corners, next)) onChange.current(next.every(([x, y], i) => Math.abs(x - FULL[i][0]) < 1e-6 && Math.abs(y - FULL[i][1]) < 1e-6) ? null : next);
  }, [box?.width, box?.height, p.corners, p.rotate, rect.left, rect.top, rect.right, rect.bottom]);

  const setRect = (next: Rect, start = rect) => {
    const points = cornersForRect(constrainRect(start, next, polygon), p.rotate);
    const full = points.every(([x, y], i) => Math.abs(x - FULL[i][0]) < 1e-6 && Math.abs(y - FULL[i][1]) < 1e-6);
    p.onChange(full ? null : points);
  };
  const pointAt = (e: React.PointerEvent<HTMLButtonElement>): Point | null => {
    const root = wrapper.current?.getBoundingClientRect();
    if (!root || !box?.width || !box.height) return null;
    return [clamp((e.clientX - root.left - box.left) / box.width), clamp((e.clientY - root.top - box.top) / box.height)];
  };
  const begin = (mode: Drag["mode"]) => (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const pointer = pointAt(e);
    if (!pointer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, pointer, rect, id: e.pointerId };
  };
  const pointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const active = drag.current;
    if (!active || active.id !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId) || !box?.width || !box.height) return;
    const point = pointAt(e);
    if (!point) return;
    const next = active.mode === "move"
      ? moveRect(active.rect, [point[0] - active.pointer[0], point[1] - active.pointer[1]])
      : resizeRect(active.rect, point, ratio, box.width, box.height);
    setRect(next, active.rect);
  };
  const keyFrame = (mode: Drag["mode"]) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const delta: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = delta[e.key];
    if (!d || !box?.width || !box.height) return;
    e.preventDefault();
    e.stopPropagation();
    const next = mode === "move"
      ? moveRect(rect, d)
      : resizeRect(rect, [rect.right + d[0], rect.bottom + d[1]], ratio, box.width, box.height);
    setRect(next, rect);
  };

  const left = box ? box.left + rect.left * box.width : 0;
  const top = box ? box.top + rect.top * box.height : 0;
  const width = box ? (rect.right - rect.left) * box.width : 0;
  const height = box ? (rect.bottom - rect.top) * box.height : 0;

  return (
    <div className="at-fixed-crop-wrap" ref={wrapper}>
      <CropTool
        src={p.src}
        rotate={p.rotate}
        bw={p.bw}
        corners={p.corners}
        onChange={p.onChange}
      />
      {box && (
        <>
          <button
            className="at-fixed-move"
            aria-label="Déplacer le cadre de recadrage avec les flèches"
            style={{ left, top, width, height }}
            onPointerDown={begin("move")}
            onPointerMove={pointerMove}
            onKeyDown={keyFrame("move")}
          />
          <button
            className="at-fixed-resize"
            aria-label="Redimensionner le cadre sans changer sa proportion"
            style={{ left: left + width, top: top + height }}
            onPointerDown={begin("resize")}
            onPointerMove={pointerMove}
            onKeyDown={keyFrame("resize")}
          />
        </>
      )}
    </div>
  );
}
