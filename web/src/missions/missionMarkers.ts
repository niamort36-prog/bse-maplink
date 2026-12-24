import { useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Mission, MissionIcon } from '@bse/shared';
import { renderObjectImage } from '../objects/render';
import type { ShownObject } from '../objects/outbox';

/**
 * Points des missions sur la carte (D94) : marqueurs HTML (pas de glyphes distants),
 * seulement ce que l'appareil a reçu — chez un joueur, ses missions ouvertes.
 */
export function useMissionMarkers(map: maplibregl.Map | null, missions: readonly Mission[], onPick?: (m: Mission) => void, selectedId?: string | null) {
  useEffect(() => {
    if (!map) return;
    const markers = missions
      .filter((m) => m.position)
      .map((m) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `mission-marker mission-${m.status}${m.id === selectedId ? ' selected' : ''}`;
        el.title = m.title;
        const label = document.createElement('span');
        label.textContent = m.title;
        el.append(label);
        if (onPick) el.addEventListener('click', (e) => {
          e.stopPropagation();
          onPick(m);
        });
        return new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(m.position!).addTo(map);
      });
    return () => markers.forEach((mk) => mk.remove());
  }, [map, missions, onPick, selectedId]);
}

/** Dessin d'une icône de mission, le même que les marqueurs de la carte (D120). */
function draw(canvas: HTMLCanvasElement, i: MissionIcon, ratio: number) {
  const o = { kind: 'marker', label: i.label, updatedAt: '', style: { iconKey: i.iconKey, affiliation: 'friend', color: i.color, showTime: false } } as ShownObject;
  const image = renderObjectImage(o, ratio, () => draw(canvas, i, ratio));
  if (!image) return; // redessinée quand l'icône arrive
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.style.width = `${image.width / ratio}px`;
  canvas.getContext('2d')!.putImageData(image, 0, 0);
}

/** Icônes des missions (départ et phases reçues), non cliquables. */
export function useMissionIcons(map: maplibregl.Map | null, icons: readonly MissionIcon[]) {
  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const markers = icons.map((i) => {
      const el = document.createElement('canvas');
      el.className = 'mission-icon';
      draw(el, i, ratio);
      return new maplibregl.Marker({ element: el }).setLngLat(i.position).addTo(map);
    });
    return () => markers.forEach((mk) => mk.remove());
  }, [map, icons]);
}
