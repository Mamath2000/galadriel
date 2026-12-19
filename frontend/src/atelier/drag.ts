import { useState } from "react";

/** Glisser-déposer de photos (Trier et grouper, Groupes) : `drag`, celles qu'on glisse ; `over`, la zone survolée. */
export function useDrag() {
  const [drag, setDrag] = useState<string[]>([]);
  const [over, setOver] = useState<string | null>(null);

  /** Ce qui se glisse ; liste vide : rien. */
  const grab = (ids: string[]) => ({
    draggable: ids.length > 0,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", ids.join(" "));
      setDrag(ids);
    },
    onDragEnd: () => {
      setDrag([]);
      setOver(null);
    },
  });
  /** Zone où déposer : `key` la met en évidence. Sans effet si on n'y glisse pas des photos. */
  const zone = (key: string, drop: (ids: string[]) => void, allowed = true) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!drag.length) return;
      e.stopPropagation();
      if (allowed) e.preventDefault();
      const now = allowed ? key : null;
      if (over !== now) setOver(now);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === key ? null : o));
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (drag.length && allowed) drop(drag);
      setDrag([]);
      setOver(null);
    },
  });
  return { drag, over, grab, zone };
}
