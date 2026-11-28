import { useEffect, useRef, useState } from "react";
import type { Point } from "./api";
import { bounds, clamp, FULL, fromView, isFull, rectToCorners, toView, viewSize, type Rect } from "./crop";

const LABELS = ["Coin haut gauche", "Coin haut droit", "Coin bas droit", "Coin bas gauche"];
const MIN = 0.03; // plus petit cadre, en part de l'image affichée

/** Image de l'original tournée à l'affichage, avec son cadre de recadrage.
 *
 * - libre : 4 coins déplaçables indépendamment (souris, doigt, flèches) ;
 * - `locked` : rectangle droit de proportion fixe (celle du cadre reçu) ; glisser l'intérieur le déplace, un coin le
 *   redimensionne depuis le coin opposé, la molette l'agrandit ou le réduit autour de son centre, sans déformation.
 *
 * Les coins restent dans le repère de l'original : tourner l'image ne les change pas. */
export function CropTool(p: {
  src: string;
  rotate: number;
  bw: boolean;
  corners: Point[] | null;
  locked?: boolean;
  onChange?: (corners: Point[] | null) => void; // absent : image seule, sans cadre
  onSize?: (natural: [number, number]) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: Point; rect: Rect } | null>(null);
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

  // Taille affichée : l'image tournée tient dans la place disponible.
  const [nw, nh] = natural ?? [4, 3];
  const [dw, dh] = viewSize([nw, nh], p.rotate);
  const scale = Math.min(room[0] / dw, room[1] / dh) || 0;
  const [bw, bh] = [dw * scale, dh * scale];
  const [iw, ih] = [nw * scale, nh * scale];

  const corners = p.corners ?? FULL;
  const view = corners.map((c) => toView(c, p.rotate));
  const rect = bounds(view);
  const pts = view.map(([u, v]) => `${u * 100},${v * 100}`).join(" ");
  // Poignées : coins de l'original affichés (libre), ou coins HG HD BD BG du rectangle affiché (cadre fixe).
  const handles: Point[] = p.locked
    ? [[rect.left, rect.top], [rect.right, rect.top], [rect.right, rect.bottom], [rect.left, rect.bottom]]
    : view;
  const editable = !!p.onChange;

  const emit = (cs: Point[] | null) => p.onChange?.(cs && isFull(cs) ? null : cs);
  const setPoint = (i: number, [u, v]: Point) => emit(corners.map((c, k) => (k === i ? fromView([clamp(u), clamp(v)], p.rotate) : c)));
  const setRect = (r: Rect) => emit(rectToCorners(r, p.rotate));

  /** Cadre fixe redimensionné : le coin `i` va vers `pt`, le coin opposé ne bouge pas, la proportion est gardée. */
  const resize = (i: number, [u, v]: Point) => {
    const aspect = ((rect.right - rect.left) * dw) / ((rect.bottom - rect.top) * dh || 1);
    const su = i === 1 || i === 2 ? 1 : -1;
    const sv = i >= 2 ? 1 : -1;
    const au = su > 0 ? rect.left : rect.right;
    const av = sv > 0 ? rect.top : rect.bottom;
    const maxW = Math.min((su > 0 ? 1 - au : au) * dw, (sv > 0 ? 1 - av : av) * dh * aspect);
    const want = Math.max(Math.max(0, (u - au) * su) * dw, Math.max(0, (v - av) * sv) * dh * aspect);
    const w = clamp(want, Math.min(MIN * dw, maxW), maxW);
    const [wu, hv] = [w / dw, w / aspect / dh];
    setRect({
      left: su > 0 ? au : au - wu,
      right: su > 0 ? au + wu : au,
      top: sv > 0 ? av : av - hv,
      bottom: sv > 0 ? av + hv : av,
    });
  };
  const moveRect = (from: Rect, du: number, dv: number) => {
    const w = from.right - from.left;
    const h = from.bottom - from.top;
    const left = clamp(from.left + du, 0, 1 - w);
    const top = clamp(from.top + dv, 0, 1 - h);
    setRect({ left, top, right: left + w, bottom: top + h });
  };

  /** Molette sur un cadre fixe : l'agrandir ou le réduire autour de son centre, sans sortir de l'image. */
  const zoom = (e: WheelEvent) => {
    if (!p.locked || !p.onChange) return;
    e.preventDefault();
    const w = rect.right - rect.left;
    const h = rect.bottom - rect.top;
    // Pas fin : 1,5 % par cran de molette (~100 px), proportionnel au défilement d'un pavé tactile.
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const k = Math.min(Math.exp(-clamp(px, -300, 300) * 0.00015), 1 / w, 1 / h);
    const [nw2, nh2] = [w * k, h * k];
    if (Math.min(nw2, nh2) < MIN) return;
    const left = clamp((rect.left + rect.right) / 2 - nw2 / 2, 0, 1 - nw2);
    const top = clamp((rect.top + rect.bottom) / 2 - nh2 / 2, 0, 1 - nh2);
    setRect({ left, top, right: left + nw2, bottom: top + nh2 });
  };
  const onWheel = useRef(zoom);
  onWheel.current = zoom;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = (e: WheelEvent) => onWheel.current(e);
    el.addEventListener("wheel", on, { passive: false }); // passif par défaut : la page défilerait
    return () => el.removeEventListener("wheel", on);
  }, []);

  const at = (e: React.PointerEvent): Point => {
    const r = box.current!.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const grab = (e: React.PointerEvent<HTMLElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    drag.current = { from: at(e), rect };
  };
  const handleMove = (i: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !box.current) return;
    if (p.locked) resize(i, at(e));
    else setPoint(i, at(e));
  };
  const bodyMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !box.current || !d) return;
    const [u, v] = at(e);
    moveRect(d.rect, u - d.from[0], v - d.from[1]);
  };
  const arrow = (e: React.KeyboardEvent): Point | null => {
    const step = e.shiftKey ? 0.02 : 0.004;
    const d: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = d[e.key];
    if (!delta) return null;
    e.preventDefault();
    e.stopPropagation(); // les flèches ne changent pas de photo quand le cadre a le focus
    return delta;
  };
  const handleKey = (i: number) => (e: React.KeyboardEvent) => {
    const d = arrow(e);
    if (!d) return;
    const [u, v] = handles[i];
    if (p.locked) resize(i, [u + d[0], v + d[1]]);
    else setPoint(i, [u + d[0], v + d[1]]);
  };

  return (
    <div className="at-stage" ref={stage}>
      <div className="at-crop" ref={box} style={{ width: bw, height: bh, visibility: natural ? "visible" : "hidden" }}>
        <img
          key={p.src}
          src={p.src}
          alt=""
          draggable={false}
          onLoad={(e) => {
            const size: [number, number] = [e.currentTarget.naturalWidth, e.currentTarget.naturalHeight];
            setLoaded({ src: p.src, size });
            p.onSize?.(size);
          }}
          style={{
            width: iw,
            height: ih,
            left: (bw - iw) / 2,
            top: (bh - ih) / 2,
            transform: `rotate(${p.rotate}deg)`,
            filter: p.bw ? "grayscale(1)" : undefined,
          }}
        />
        {editable && (
          <>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {p.corners && <path d={`M0,0H100V100H0Z M${pts.split(" ").join(" L")}Z`} fillRule="evenodd" className="mask" />}
              <polygon points={pts} />
            </svg>
            {p.locked && (
              <div
                className="at-frame"
                role="button"
                tabIndex={0}
                aria-label="Cadre : glisser ou flèches pour le déplacer"
                style={{ left: `${rect.left * 100}%`, top: `${rect.top * 100}%`, width: `${(rect.right - rect.left) * 100}%`, height: `${(rect.bottom - rect.top) * 100}%` }}
                onPointerDown={grab}
                onPointerMove={bodyMove}
                onKeyDown={(e) => {
                  const d = arrow(e);
                  if (d) moveRect(rect, d[0], d[1]);
                }}
              />
            )}
            {handles.map(([u, v], i) => (
              <button
                key={i}
                className="at-handle"
                aria-label={`${LABELS[i]} (flèches pour ${p.locked ? "redimensionner" : "déplacer"})`}
                style={{ left: `${u * 100}%`, top: `${v * 100}%` }}
                onPointerDown={grab}
                onPointerMove={handleMove(i)}
                onKeyDown={handleKey(i)}
              />
            ))}
          </>
        )}
      </div>
      {!natural && <div className="at-loading">Chargement…</div>}
    </div>
  );
}
