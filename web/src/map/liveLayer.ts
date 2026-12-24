import { useEffect, useRef } from 'react';
import { whenStyleReady } from './whenReady';
import type * as maplibregl from 'maplibre-gl';
import type { LiveSnapshot } from '@bse/shared';
import { buildMapSymbols, specKey, type MapSymbol, type Viewer } from '../live/features';
import { renderSymbol } from '../live/symbolImage';
import { visibleInterval } from './power';

const SOURCE = 'live-members';
const LAYER = 'live-members-symbols';

/** Joueur sous un point de l'écran : le plus proche, soi-même compris (`self`, dessiné à part) ; null s'il n'y en a pas. */
export function memberAt(map: maplibregl.Map, point: { x: number; y: number }, self: { id: string; at: [number, number] } | null): string | null {
  const away = (at: [number, number]) => {
    const p = map.project(at);
    return Math.hypot(p.x - point.x, p.y - point.y);
  };
  let best = self && away(self.at) <= 24 ? { id: self.id, d: away(self.at) } : null;
  for (const f of map.getLayer(LAYER) ? map.queryRenderedFeatures([point.x, point.y], { layers: [LAYER] }) : []) {
    if (f.properties?.unit || f.geometry.type !== 'Point') continue;
    const d = away(f.geometry.coordinates as [number, number]);
    if (!best || d < best.d) best = { id: String(f.properties?.id), d };
  }
  return best?.id ?? null;
}

/**
 * Couche des membres en direct. Comme toute couche métier, elle est retracée
 * à chaque changement de fond (`style.load`, voir CLAUDE.md).
 */
export function useLiveLayer(
  map: maplibregl.Map | null,
  snapshot: LiveSnapshot | null,
  viewer: Viewer,
  clockSkew: number,
  onSelect?: (symbol: MapSymbol) => void,
) {
  const state = useRef({ snapshot, viewer, clockSkew, onSelect, symbols: [] as MapSymbol[] });
  state.current = { ...state.current, snapshot, viewer, clockSkew, onSelect };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    const redraw = () => {
      const { snapshot: s, viewer: v, clockSkew: skew } = state.current;
      if (!whenStyleReady(map, redraw)) return;
      const symbols = s ? buildMapSymbols(s, map.getZoom(), v, Date.now() + skew) : [];
      state.current.symbols = symbols;
      for (const sym of symbols) {
        const key = specKey(sym.spec);
        if (!map.hasImage(key)) {
          const { image, pixelRatio } = renderSymbol(sym.spec, ratio);
          map.addImage(key, image, { pixelRatio });
        }
      }
      const data: maplibregl.GeoJSONSourceSpecification['data'] = {
        type: 'FeatureCollection',
        features: symbols.map((sym) => ({
          type: 'Feature',
          id: sym.id,
          properties: { id: sym.id, icon: specKey(sym.spec), stale: sym.stale, unit: sym.kind === 'unit' },
          geometry: { type: 'Point', coordinates: [sym.lon, sym.lat] },
        })),
      };
      const source = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (source) {
        source.setData(data);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data });
      map.addLayer({
        id: LAYER,
        type: 'symbol',
        source: SOURCE,
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          // Les escouades passent au-dessus des individus isolés.
          'symbol-sort-key': ['case', ['get', 'unit'], 1, 0],
        },
        paint: { 'icon-opacity': ['case', ['get', 'stale'], 0.45, 1] },
      });
    };

    const click = (e: maplibregl.MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      const sym = state.current.symbols.find((x) => x.id === id);
      if (sym) state.current.onSelect?.(sym);
    };
    const pointer = (cursor: string) => () => {
      map.getCanvas().style.cursor = cursor;
    };
    const enter = pointer('pointer');
    const leave = pointer('');

    map.on('style.load', redraw);
    map.on('zoomend', redraw);
    map.on('click', LAYER, click);
    map.on('mouseenter', LAYER, enter);
    map.on('mouseleave', LAYER, leave);
    // Une position vieillit même sans nouvel événement : on réévalue l'estompage.
    const stopTick = visibleInterval(redraw, 10_000);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      stopTick();
      map.off('style.load', redraw);
      map.off('zoomend', redraw);
      map.off('click', LAYER, click);
      map.off('mouseenter', LAYER, enter);
      map.off('mouseleave', LAYER, leave);
    };
  }, [map]);

  // Nouvelle photo ou nouvel événement : on redessine.
  useEffect(() => {
    redrawRef.current();
  }, [map, snapshot, viewer.teamId, viewer.selfId, viewer.omniscient, viewer.fills, viewer.filter]);
}
