import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { EscortState, Zone } from '@bse/shared';
import { escortArrows } from '../escort/model';
import { whenStyleReady } from './whenReady';

const SOURCE = 'escort-route';
const LAYERS = { casing: 'escort-route-casing', line: 'escort-route-line', headCasing: 'escort-route-head-casing', head: 'escort-route-head' };
const BELOW = 'live-members-symbols';
/** Or de la charte pour le chemin à faire ; gris pour les tronçons déjà faits. */
const TODO = '#C9A23A';
const DONE = '#8A8F8F';

/**
 * Chemin imposé de l'escorte (D77) : flèches d'une zone d'étape à la suivante,
 * dans le style de celles des drapeaux. Rien si l'ordre est libre. Retracé
 * après chaque changement de fond de carte (`style.load`).
 */
export function useEscortLayer(map: maplibregl.Map | null, state: Pick<EscortState, 'ordered' | 'steps' | 'enabled'> | null, zones: readonly Zone[]) {
  const data = useRef({ state, zones });
  data.current = { state, zones };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { state: s, zones: z } = data.current;
      const arrows = s && s.steps.length > 1 ? escortArrows(s, z) : [];
      const features = arrows.flatMap((a) => [
        { type: 'Feature' as const, properties: { color: a.done ? DONE : TODO }, geometry: { type: 'LineString' as const, coordinates: a.line } },
        { type: 'Feature' as const, properties: { color: a.done ? DONE : TODO }, geometry: { type: 'Polygon' as const, coordinates: [a.head] } },
      ]);
      const fc = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(fc);
      map.addSource(SOURCE, { type: 'geojson', data: fc });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      const isLine = ['==', ['geometry-type'], 'LineString'] as maplibregl.FilterSpecification;
      const isHead = ['==', ['geometry-type'], 'Polygon'] as maplibregl.FilterSpecification;
      map.addLayer({ id: LAYERS.casing, type: 'line', source: SOURCE, filter: isLine, layout: { 'line-cap': 'round' }, paint: { 'line-color': '#0A0F0F', 'line-width': 6, 'line-opacity': 0.55 } }, before);
      map.addLayer({ id: LAYERS.line, type: 'line', source: SOURCE, filter: isLine, layout: { 'line-cap': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5] } }, before);
      map.addLayer({ id: LAYERS.headCasing, type: 'line', source: SOURCE, filter: isHead, paint: { 'line-color': '#0A0F0F', 'line-width': 3, 'line-opacity': 0.55 } }, before);
      map.addLayer({ id: LAYERS.head, type: 'fill', source: SOURCE, filter: isHead, paint: { 'fill-color': ['get', 'color'] } }, before);
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      if (!map.getStyle()) return;
      for (const id of Object.values(LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, state, zones]);
}
