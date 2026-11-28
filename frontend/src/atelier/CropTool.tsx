import { useEffect, useRef, useState } from "react";
import type { Point } from "./api";

const FULL: Point[] = [[0, 0], [1, 0], [1, 1], [0, 1]];
const LABELS = ["Coin haut gauche", "Coin haut droit", "Coin bas droit", "Coin bas gauche"]; // de l'original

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

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const isFull = (cs: Point[]) => cs.every(([x, y], i) => x === FULL[i][0] && y === FULL[i][1]);

/** Image de l'original tournée à l'affichage, avec 4 coins déplaçables (souris, doigt ou flèches du clavier).
 * Les coins restent dans le repère de l'original : tourner l'image ne les change pas. */
export function CropTool(p: {
  src: string;
  rotate: number;
  bw: boolean;
  corners: Point[] | null;
  onChange: (corners: Point[] | null) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<[number, number]>([0, 0]);
  const [loaded, setLoaded] = useState<{ src: string; size: [number, number] } | null>(null);
  const natural = loaded?.src === p.src ? loaded.size : null; // taille de l'image affichée, pas de la précédente

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setRoom([e.contentRect.width, e.contentRect.height]));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const corners = p.corners ?? FULL;
  const set = (cs: Point[]) => p.onChange(isFull(cs) ? null : cs);

  // Taille affichée : l'image tournée tient dans la place disponible.
  const [nw, nh] = natural ?? [4, 3];
  const turned = p.rotate % 180 !== 0;
  const [dw, dh] = turned ? [nh, nw] : [nw, nh];
  const scale = Math.min(room[0] / dw, room[1] / dh) || 0;
  const [bw, bh] = [dw * scale, dh * scale];
  const [iw, ih] = [nw * scale, nh * scale];

  const view = corners.map((c) => toView(c, p.rotate));
  const pts = view.map(([u, v]) => `${u * 100},${v * 100}`).join(" ");

  const grab = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const move = (i: number) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const pt = fromView([clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)], p.rotate);
    set(corners.map((c, k) => (k === i ? pt : c)));
  };
  const key = (i: number) => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const d: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = d[e.key];
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation(); // les flèches ne changent pas de photo quand un coin a le focus
    const [u, v] = view[i];
    const pt = fromView([clamp(u + delta[0]), clamp(v + delta[1])], p.rotate);
    set(corners.map((c, k) => (k === i ? pt : c)));
  };

  return (
    <div className="at-stage" ref={stage}>
      <div className="at-crop" ref={box} style={{ width: bw, height: bh, visibility: natural ? "visible" : "hidden" }}>
        <img
          key={p.src}
          src={p.src}
          alt=""
          draggable={false}
          onLoad={(e) => setLoaded({ src: p.src, size: [e.currentTarget.naturalWidth, e.currentTarget.naturalHeight] })}
          style={{
            width: iw,
            height: ih,
            left: (bw - iw) / 2,
            top: (bh - ih) / 2,
            transform: `rotate(${p.rotate}deg)`,
            filter: p.bw ? "grayscale(1)" : undefined,
          }}
        />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {p.corners && <path d={`M0,0H100V100H0Z M${pts.split(" ").join(" L")}Z`} fillRule="evenodd" className="mask" />}
          <polygon points={pts} />
        </svg>
        {view.map(([u, v], i) => (
          <button
            key={i}
            className="at-handle"
            aria-label={`${LABELS[i]} (flèches pour déplacer)`}
            style={{ left: `${u * 100}%`, top: `${v * 100}%` }}
            onPointerDown={grab}
            onPointerMove={move(i)}
            onKeyDown={key(i)}
          />
        ))}
      </div>
      {!natural && <div className="at-loading">Chargement…</div>}
    </div>
  );
}
