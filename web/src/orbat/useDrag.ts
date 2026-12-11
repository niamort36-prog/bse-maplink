import { useCallback, useRef, useState } from 'react';
import type { Dragged } from './tree';

/**
 * Glisser-déposer au doigt comme à la souris (le DnD HTML5 ne marche pas
 * sur écran tactile). La cible est trouvée sous le doigt par
 * `[data-drop]` : la valeur est l'id d'unité, ou vide pour le sommet.
 */
export function useDrag(onDrop: (d: Dragged, target: string | null) => void) {
  const [drag, setDrag] = useState<{ item: Dragged; label: string; x: number; y: number; over: string | null | undefined } | null>(null);
  const start = useRef<{ x: number; y: number; item: Dragged; label: string } | null>(null);

  const targetAt = (x: number, y: number): string | null | undefined => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    if (!el) return undefined;
    return el.dataset.drop || null;
  };

  const handleProps = useCallback(
    (item: Dragged, label: string) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, y: e.clientY, item, label };
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const s = start.current;
        if (!s) return;
        if (!drag && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 6) return;
        setDrag({ item: s.item, label: s.label, x: e.clientX, y: e.clientY, over: targetAt(e.clientX, e.clientY) });
      },
      onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
        const s = start.current;
        start.current = null;
        if (s && drag) {
          const target = targetAt(e.clientX, e.clientY);
          if (target !== undefined) onDrop(s.item, target);
        }
        setDrag(null);
      },
      onPointerCancel: () => {
        start.current = null;
        setDrag(null);
      },
    }),
    [drag, onDrop],
  );

  return { drag, handleProps };
}
