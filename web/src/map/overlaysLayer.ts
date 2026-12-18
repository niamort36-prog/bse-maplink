import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { overlayCorners, type MapOverlay } from '@bse/shared';
import type { Identity } from '../api/client';
import { croppedOverlayUrl } from '../overlays/images';
import { whenStyleReady } from './whenReady';

const PREFIX = 'overlay-';
type Coords = [[number, number], [number, number], [number, number], [number, number]];
interface Drawn {
  cropKey: string;
  coordsKey: string;
}

const cropKey = (o: MapOverlay) => `${o.crop.x},${o.crop.y},${o.crop.w},${o.crop.h}`;

/** Premier calque métier : les images passent sous lui, au-dessus du fond de carte. */
function firstBusinessLayer(map: maplibregl.Map): string | undefined {
  return map.getStyle().layers.find((l) => l.type !== 'background' && l.type !== 'raster' && l.type !== 'hillshade')?.id;
}

/**
 * Images superposées sur la carte (D100) : chacune est une source « image » posée par
 * ses quatre coins (calculés par `overlayCorners`), juste au-dessus du fond et sous
 * toutes les couches métier. Le recadrage est dessiné par l'appareil (blob local).
 * Retracé à chaque changement de fond ; `hidden` masque des images sans les oublier.
 */
export function useOverlaysLayer(map: maplibregl.Map | null, gameId: string | null, overlays: MapOverlay[], as: Identity, hidden?: ReadonlySet<string>) {
  const data = useRef({ gameId, overlays, as, hidden });
  data.current = { gameId, overlays, as, hidden };
  const drawn = useRef(new Map<string, Drawn>());
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    let alive = true;
    const remove = (id: string) => {
      if (map.getLayer(PREFIX + id)) map.removeLayer(PREFIX + id);
      if (map.getSource(PREFIX + id)) map.removeSource(PREFIX + id);
      drawn.current.delete(id);
    };
    const draw = () => {
      if (!alive || !whenStyleReady(map, draw)) return;
      const { gameId: g, overlays: list, as: who, hidden: hide } = data.current;
      const shown = g ? list.filter((o) => !hide?.has(o.id)) : [];
      for (const id of [...drawn.current.keys()]) if (!shown.some((o) => o.id === id)) remove(id);
      for (const o of shown) {
        const coords = overlayCorners(o) as Coords;
        const coordsKey = JSON.stringify(coords);
        const ck = cropKey(o);
        const cur = drawn.current.get(o.id);
        const src = map.getSource(PREFIX + o.id) as maplibregl.ImageSource | undefined;
        if (cur && src) {
          if (cur.cropKey === ck) {
            if (cur.coordsKey !== coordsKey) src.setCoordinates(coords);
          } else {
            void croppedOverlayUrl(g!, o.id, o.crop, who).then((url) => {
              const latest = data.current.overlays.find((x) => x.id === o.id);
              if (!alive || !url || !latest || cropKey(latest) !== ck || !map.getSource(PREFIX + o.id)) return;
              (map.getSource(PREFIX + o.id) as maplibregl.ImageSource).updateImage({ url, coordinates: overlayCorners(latest) as Coords });
            });
          }
          drawn.current.set(o.id, { cropKey: ck, coordsKey });
          map.setPaintProperty(PREFIX + o.id, 'raster-opacity', o.opacity);
          continue;
        }
        if (cur) continue; // image en cours de chargement
        drawn.current.set(o.id, { cropKey: ck, coordsKey });
        void croppedOverlayUrl(g!, o.id, o.crop, who).then((url) => {
          const latest = data.current.overlays.find((x) => x.id === o.id);
          if (!alive || !latest || data.current.hidden?.has(o.id)) return;
          if (!url) {
            drawn.current.delete(o.id); // nouvel essai au prochain dessin
            return;
          }
          if (map.getSource(PREFIX + o.id) || !whenStyleReady(map, draw)) return;
          map.addSource(PREFIX + o.id, { type: 'image', url, coordinates: overlayCorners({ ...latest, crop: o.crop }) as Coords });
          map.addLayer({ id: PREFIX + o.id, type: 'raster', source: PREFIX + o.id, paint: { 'raster-opacity': latest.opacity, 'raster-fade-duration': 0 } }, firstBusinessLayer(map));
          draw(); // remet l'ordre et rattrape un réglage arrivé pendant le chargement
        });
      }
      // Ordre d'empilement : le plus grand `order` au-dessus.
      const before = firstBusinessLayer(map);
      for (const o of shown) if (map.getLayer(PREFIX + o.id)) map.moveLayer(PREFIX + o.id, before);
    };
    redrawRef.current = draw;
    const onStyle = () => {
      drawn.current.clear();
      draw();
    };
    map.on('style.load', onStyle);
    draw();
    return () => {
      alive = false;
      map.off('style.load', onStyle);
      try {
        for (const id of [...drawn.current.keys()]) remove(id);
      } catch {
        // Carte déjà détruite.
      }
      redrawRef.current = () => {};
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [overlays, gameId, hidden]);
}
