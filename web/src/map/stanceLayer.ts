import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { roleSidc } from '@bse/shared';
import { destination, type LonLat } from '../objects/geometry';
import { specKey, type SymbolSpec } from '../live/features';
import { renderSymbol } from '../live/symbolImage';
import { whenStyleReady } from './whenReady';

const SOURCE = 'stance';
const LAYERS = { cone: 'stance-cone', edge: 'stance-edge', path: 'stance-path', ghost: 'stance-ghost' };
const GOLD = '#C9A23A';

export interface Ghost {
  id: string;
  /** null : seulement le secteur (le chef, déjà à sa place). */
  symbol: { role: string; name: string } | null;
  at: LonLat;
  facing: number;
  arc: number;
}

/** Part du secteur : pointe sur l'homme, arc à `radius` mètres. */
function cone(g: Ghost, radius: number): LonLat[] {
  const steps = Math.max(4, Math.round(g.arc / 10));
  const arc = Array.from({ length: steps + 1 }, (_, i) => destination(g.at, g.facing - g.arc / 2 + (g.arc * i) / steps, radius));
  return [g.at, ...arc, g.at];
}

const specOf = (s: { role: string; name: string }): SymbolSpec => ({
  sidc: roleSidc(s.role, 'friend'), fill: null, label: s.name, topLeft: null, bottomLeft: null, accent: GOLD, status: 'alive', heading: null,
});

/** Fantômes du dispositif (D121) : symbole translucide à la place à prendre, secteur à couvrir, chemin pour y aller. */
export function useStanceLayer(map: maplibregl.Map | null, ghosts: Ghost[], radius: number, path: [LonLat, LonLat] | null) {
  const state = useRef({ ghosts, radius, path });
  state.current = { ghosts, radius, path };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { ghosts: list, radius: r, path: way } = state.current;
      const features: Array<Record<string, unknown>> = [];
      for (const g of list) {
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [cone(g, r)] } });
        if (!g.symbol) continue;
        const spec = specOf(g.symbol);
        const key = specKey(spec);
        if (!map.hasImage(key)) {
          const { image, pixelRatio } = renderSymbol(spec, ratio);
          map.addImage(key, image, { pixelRatio });
        }
        features.push({ type: 'Feature', properties: { icon: key }, geometry: { type: 'Point', coordinates: g.at } });
      }
      if (way) features.push({ type: 'Feature', properties: { way: true }, geometry: { type: 'LineString', coordinates: way } });
      const data = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      // Sous les joueurs : l'homme qui arrive passe au-dessus de son fantôme.
      const before = map.getLayer('live-members-symbols') ? 'live-members-symbols' : undefined;
      map.addLayer({ id: LAYERS.cone, type: 'fill', source: SOURCE, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': GOLD, 'fill-opacity': 0.22 } }, before);
      map.addLayer({ id: LAYERS.edge, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': GOLD, 'line-width': 1.5, 'line-opacity': 0.8 } }, before);
      map.addLayer({ id: LAYERS.path, type: 'line', source: SOURCE, filter: ['has', 'way'], paint: { 'line-color': GOLD, 'line-width': 2.5, 'line-dasharray': [2, 2] } }, before);
      map.addLayer({ id: LAYERS.ghost, type: 'symbol', source: SOURCE, filter: ['has', 'icon'], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': 0.55 } }, before);
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, ghosts, radius, path?.[0][0], path?.[0][1], path?.[1][0], path?.[1][1]]);
}
