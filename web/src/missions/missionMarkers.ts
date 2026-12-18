import { useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Mission } from '@bse/shared';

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
