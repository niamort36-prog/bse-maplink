import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { whenStyleReady } from './whenReady';

export interface Trail {
  id: string;
  color: string;
  coords: [number, number][];
}

/** Événement visuel bref (§3.8) : entrée de zone, touché, perk… `fade` de 1 (tout juste) à 0. */
export interface Flash {
  id: string;
  lon: number;
  lat: number;
  color: string;
  fade: number;
}

const TRAILS = 'replay-trails';
const FLASHES = 'replay-flashes';
/** Sous les symboles des joueurs. */
const BELOW = ['map-objects-fill', 'live-members-symbols'];

/**
 * Traînées et éclairs d'événements du replay. Comme toute couche métier,
 * retracée à chaque changement de fond (`style.load`).
 */
export function useReplayLayer(map: maplibregl.Map | null, trails: readonly Trail[], flashes: readonly Flash[]) {
  const state = useRef({ trails, flashes });
  state.current = { trails, flashes };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const trailData = {
        type: 'FeatureCollection' as const,
        features: state.current.trails.map((tr) => ({ type: 'Feature' as const, properties: { color: tr.color }, geometry: { type: 'LineString' as const, coordinates: tr.coords } })),
      };
      const flashData = {
        type: 'FeatureCollection' as const,
        features: state.current.flashes.map((f) => ({ type: 'Feature' as const, properties: { color: f.color, fade: f.fade }, geometry: { type: 'Point' as const, coordinates: [f.lon, f.lat] } })),
      };
      const trailSrc = map.getSource(TRAILS) as maplibregl.GeoJSONSource | undefined;
      if (trailSrc) {
        trailSrc.setData(trailData);
        (map.getSource(FLASHES) as maplibregl.GeoJSONSource | undefined)?.setData(flashData);
        return;
      }
      const before = BELOW.find((l) => map.getLayer(l));
      map.addSource(TRAILS, { type: 'geojson', data: trailData });
      map.addLayer(
        { id: TRAILS, type: 'line', source: TRAILS, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 0.65 } },
        before,
      );
      map.addSource(FLASHES, { type: 'geojson', data: flashData });
      map.addLayer(
        {
          id: FLASHES,
          type: 'circle',
          source: FLASHES,
          paint: {
            // L'anneau grandit et s'efface : on voit où l'événement a eu lieu.
            'circle-radius': ['+', 10, ['*', 26, ['-', 1, ['get', 'fade']]]],
            'circle-color': ['get', 'color'],
            'circle-opacity': ['*', 0.25, ['get', 'fade']],
            'circle-stroke-color': ['get', 'color'],
            'circle-stroke-width': 3,
            'circle-stroke-opacity': ['get', 'fade'],
          },
        },
        before,
      );
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      for (const id of [TRAILS, FLASHES]) {
        if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource(id)) map.removeSource(id);
      }
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, trails, flashes]);
}
