import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { whenStyleReady } from './whenReady';

const HEAT = 'replay-heat';
/** Sous les traînées et les symboles. */
const BELOW = ['replay-trails', 'map-objects-fill', 'live-members-symbols'];

/**
 * Carte de chaleur des déplacements (D85) : où les joueurs sont passés le plus.
 * Couche métier comme les autres : retracée à chaque changement de fond.
 */
export function useHeatLayer(map: maplibregl.Map | null, points: readonly [number, number][] | null) {
  const state = useRef(points);
  state.current = points;
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const data = {
        type: 'FeatureCollection' as const,
        features: (state.current ?? []).map((c) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: c } })),
      };
      const src = map.getSource(HEAT) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(data);
        map.setLayoutProperty(HEAT, 'visibility', state.current ? 'visible' : 'none');
        return;
      }
      map.addSource(HEAT, { type: 'geojson', data });
      map.addLayer(
        {
          id: HEAT,
          type: 'heatmap',
          source: HEAT,
          layout: { visibility: state.current ? 'visible' : 'none' },
          paint: {
            'heatmap-weight': 0.35,
            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 18, 1.6],
            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 12, 8, 16, 22, 19, 48],
            'heatmap-opacity': 0.75,
            // Bleu froid → or → rouge : passages rares à très fréquents.
            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', 0.15, '#2b6cb0', 0.4, '#38b2ac', 0.65, '#d4a017', 0.85, '#ff8a3d', 1, '#ff3b3b'],
          },
        },
        BELOW.find((l) => map.getLayer(l)),
      );
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      if (map.getLayer(HEAT)) map.removeLayer(HEAT);
      if (map.getSource(HEAT)) map.removeSource(HEAT);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, points]);
}
