import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { RushState, Zone } from '@bse/shared';
import { circlePolygon, type LonLat } from '../objects/geometry';
import { frontLines } from '../rush/front';
import { whenStyleReady } from './whenReady';

const SOURCE = 'rush';
const LAYERS = {
  fill: 'rush-sector-fill',
  outline: 'rush-sector-outline',
  current: 'rush-sector-current',
  frontCasing: 'rush-front-casing',
  front: 'rush-front',
  frontDash: 'rush-front-dash',
};
const BELOW = 'live-members-symbols';
const GOLD = '#FFD24D';

function ring(z: Zone): LonLat[] | null {
  const g = z.geometry;
  if (g.type === 'Point') return circlePolygon(g.coordinates as LonLat, z.style.radius ?? 10);
  if (g.type === 'Polygon') return g.coordinates[0] as LonLat[];
  return null;
}

/**
 * Ruée sur la carte (D87) : secteurs pris aux couleurs des attaquants, secteur
 * actif en or qui pulse, secteurs à venir en pointillé aux couleurs de la
 * défense, et la ligne de front entre les deux camps. Retracé à chaque changement de fond.
 */
export function useRushLayer(map: maplibregl.Map | null, state: RushState | null, zones: readonly Zone[], colors: { attackers: string; defenders: string }) {
  const data = useRef({ state, zones, colors });
  data.current = { state, zones, colors };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { state: s, zones: z, colors: c } = data.current;
      const features: Array<{ type: 'Feature'; properties: Record<string, string>; geometry: { type: 'Polygon'; coordinates: LonLat[][] } | { type: 'LineString'; coordinates: LonLat[] } }> = [];
      if (s?.enabled) {
        for (const sec of s.sectors) {
          const zone = z.find((x) => x.id === sec.zoneId);
          const r = zone && ring(zone);
          if (!r) continue;
          const role = sec.capturedAt ? 'taken' : sec.zoneId === s.current ? 'current' : 'next';
          features.push({ type: 'Feature', properties: { role, color: role === 'taken' ? c.attackers : role === 'current' ? GOLD : c.defenders }, geometry: { type: 'Polygon', coordinates: [r] } });
        }
        for (const line of frontLines(s, z)) features.push({ type: 'Feature', properties: { role: 'front' }, geometry: { type: 'LineString', coordinates: line } });
      }
      const fc = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        map.setPaintProperty(LAYERS.front, 'line-color', c.attackers);
        map.setPaintProperty(LAYERS.frontDash, 'line-color', c.defenders);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data: fc });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      const role = (r: string) => ['==', ['get', 'role'], r] as maplibregl.FilterSpecification;
      const isSector = ['==', ['geometry-type'], 'Polygon'] as maplibregl.FilterSpecification;
      map.addLayer({ id: LAYERS.fill, type: 'fill', source: SOURCE, filter: isSector, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['==', ['get', 'role'], 'taken'], 0.22, ['==', ['get', 'role'], 'current'], 0.12, 0.05] } }, before);
      map.addLayer({ id: LAYERS.outline, type: 'line', source: SOURCE, filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'role'], 'current']] as maplibregl.FilterSpecification, paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 2] } }, before);
      map.addLayer({ id: LAYERS.current, type: 'line', source: SOURCE, filter: role('current'), paint: { 'line-color': GOLD, 'line-width': 4 } }, before);
      // Ligne de front : liseré sombre, trait aux couleurs de l'attaque, tirets de la défense par-dessus.
      map.addLayer({ id: LAYERS.frontCasing, type: 'line', source: SOURCE, filter: role('front'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0A0F0F', 'line-width': 9, 'line-opacity': 0.55, 'line-blur': 2 } }, before);
      map.addLayer({ id: LAYERS.front, type: 'line', source: SOURCE, filter: role('front'), layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.attackers, 'line-width': 4.5 } }, before);
      map.addLayer({ id: LAYERS.frontDash, type: 'line', source: SOURCE, filter: role('front'), layout: { 'line-join': 'round' }, paint: { 'line-color': c.defenders, 'line-width': 4.5, 'line-dasharray': [1, 2] } }, before);
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    // Le secteur actif pulse : on le repère d'un coup d'œil.
    let on = true;
    const pulse = window.setInterval(() => {
      on = !on;
      if (map.getLayer(LAYERS.current)) map.setPaintProperty(LAYERS.current, 'line-opacity', on ? 1 : 0.35);
    }, 700);
    return () => {
      window.clearInterval(pulse);
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      if (!map.getStyle()) return;
      for (const id of Object.values(LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, state, zones, colors.attackers, colors.defenders]);
}
