import { useRef } from "react";
import type { Point } from "./api";

interface Props {
  src: string;
  corners: Point[];
  onChange: (c: Point[]) => void;
}

/** Aperçu avec 4 poignées déplaçables (coordonnées normalisées 0..1 : HG, HD, BD, BG). */
export default function CropEditor({ src, corners, onChange }: Props) {
  const box = useRef<HTMLDivElement>(null);

  const drag = (i: number) => (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = box.current!.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
      onChange(corners.map((c, k) => (k === i ? ([x, y] as Point) : c)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const pts = corners.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
  return (
    <div className="crop" ref={box}>
      <img src={src} alt="" draggable={false} />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon points={pts} />
      </svg>
      {corners.map(([x, y], i) => (
        <div key={i} className="handle" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} onPointerDown={drag(i)} />
      ))}
    </div>
  );
}
