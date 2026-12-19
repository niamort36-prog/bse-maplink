import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { brPlayedNow, brZoneAt, gridLetters, type BrState } from '@bse/shared';
import { circlePolygon, type LonLat } from '../objects/geometry';
import { whenStyleReady } from './whenReady';
import { pulse, visibleInterval } from './power';

const SOURCE = 'br';
const LAYERS = { mask: 'br-mask', locked: 'br-locked', nextFill: 'br-next-fill', nextLine: 'br-next-line', edge: 'br-edge' };
const BELOW = 'live-members-symbols';
const DANGER = '#E5484D';
const NEXT = '#FFFFFF';
const WARN = '#FFB224';
/**
 * La zone interdite : un grand carré (± 0,5°, une cinquantaine de km) troué par la zone de jeu.
 * Pas le monde entier : MapLibre dessine mal un polygone aussi grand aux forts zooms (bandes sombres).
 */
const around = ([lon, lat]: LonLat): LonLat[] => [[lon - 0.5, lat - 0.5], [lon + 0.5, lat - 0.5], [lon + 0.5, lat + 0.5], [lon - 0.5, lat + 0.5], [lon - 0.5, lat - 0.5]];

type Feature = { type: 'Feature'; properties: Record<string, string>; geometry: { type: 'Polygon'; coordinates: LonLat[][] } | { type: 'LineString'; coordinates: LonLat[] } };

/** Carrés d'un quadrillage, par nom (« C4 »), en anneaux. */
function cellRing(g: { west: number; north: number; dLon: number; dLat: number }, col: number, row: number): LonLat[] {
  const w = g.west + col * g.dLon;
  const n = g.north - row * g.dLat;
  return [[w, n], [w + g.dLon, n], [w + g.dLon, n - g.dLat], [w, n - g.dLat], [w, n]];
}

/**
 * Battle Royale sur la carte (D99). Cercle : tout ce qui est hors de la zone est
 * voilé de rouge, le prochain cercle en blanc pointillé. Quadrillage : carrés
 * verrouillés en rouge, prochains carrés à tomber en orange qui clignote. La
 * géométrie se recalcule chaque seconde sur l'appareil (règles + graine + temps
 * de jeu) ; `clock` impose l'heure (replay). Retracé à chaque changement de fond.
 */
export function useBrLayer(map: maplibregl.Map | null, state: BrState | null, clock?: number, preview = false) {
  const data = useRef({ state, clock, preview });
  data.current = { state, clock, preview };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const { state: s, clock: c, preview } = data.current;
      const features: Feature[] = [];
      const zone = s?.enabled ? brZoneAt(s, c !== undefined ? s.playedMs : brPlayedNow(s)) : null;
      if (zone?.kind === 'circle') {
        const cur = circlePolygon(zone.at.current.center as LonLat, Math.max(1, zone.at.current.radius), 96);
        features.push({ type: 'Feature', properties: { role: 'mask' }, geometry: { type: 'Polygon', coordinates: [around(zone.at.current.center as LonLat), [...cur].reverse()] } });
        features.push({ type: 'Feature', properties: { role: 'edge' }, geometry: { type: 'LineString', coordinates: cur } });
        if (zone.at.next && !preview) features.push({ type: 'Feature', properties: { role: 'nextLine', color: NEXT }, geometry: { type: 'LineString', coordinates: circlePolygon(zone.at.next.center as LonLat, Math.max(1, zone.at.next.radius), 96) } });
      } else if (zone?.kind === 'grid') {
        const g = zone.at.layout;
        const outer = cellRing({ ...g, dLon: g.dLon * g.cols, dLat: g.dLat * g.rows }, 0, 0);
        features.push({ type: 'Feature', properties: { role: 'mask' }, geometry: { type: 'Polygon', coordinates: [around(outer[0]!), [...outer].reverse()] } });
        features.push({ type: 'Feature', properties: { role: 'edge' }, geometry: { type: 'LineString', coordinates: outer } });
        const locked = new Set(zone.at.locked);
        const next = new Set(zone.at.next);
        for (let row = 0; row < g.rows; row++)
          for (let col = 0; col < g.cols; col++) {
            const name = `${gridLetters(col)}${row + 1}`;
            const r = cellRing(g, col, row);
            if (locked.has(name)) features.push({ type: 'Feature', properties: { role: 'locked' }, geometry: { type: 'Polygon', coordinates: [r] } });
            else if (next.has(name)) {
              features.push({ type: 'Feature', properties: { role: 'nextFill' }, geometry: { type: 'Polygon', coordinates: [r] } });
              features.push({ type: 'Feature', properties: { role: 'nextLine', color: WARN }, geometry: { type: 'LineString', coordinates: r } });
            }
          }
      }
      const fc = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data: fc });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      const role = (r: string) => ['==', ['get', 'role'], r] as maplibregl.FilterSpecification;
      map.addLayer({ id: LAYERS.mask, type: 'fill', source: SOURCE, filter: role('mask'), paint: { 'fill-color': DANGER, 'fill-opacity': 0.22 } }, before);
      map.addLayer({ id: LAYERS.locked, type: 'fill', source: SOURCE, filter: role('locked'), paint: { 'fill-color': DANGER, 'fill-opacity': 0.4, 'fill-outline-color': DANGER } }, before);
      map.addLayer({ id: LAYERS.nextFill, type: 'fill', source: SOURCE, filter: role('nextFill'), paint: { 'fill-color': WARN, 'fill-opacity': 0.18 } }, before);
      map.addLayer({ id: LAYERS.nextLine, type: 'line', source: SOURCE, filter: role('nextLine'), paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-dasharray': [2, 2] } }, before);
      map.addLayer({ id: LAYERS.edge, type: 'line', source: SOURCE, filter: role('edge'), paint: { 'line-color': DANGER, 'line-width': 3.5 } }, before);
    };
    map.on('style.load', draw);
    redrawRef.current = draw;
    draw();
    // Le cercle se resserre en continu : une image par seconde suffit.
    const stopTimer = visibleInterval(() => {
      if (data.current.state?.enabled && data.current.state.running && data.current.clock === undefined) draw();
    }, 1000);
    // Les prochains carrés clignotent (fixes en économie).
    const stopPulse = pulse((on) => {
      if (map.getLayer(LAYERS.nextFill)) map.setPaintProperty(LAYERS.nextFill, 'fill-opacity', on ? 0.18 : 0.05);
    }, 700, () => !!(data.current.state?.enabled || data.current.preview));
    return () => {
      stopTimer();
      stopPulse();
      redrawRef.current = () => {};
      map.off('style.load', draw);
      if (!map.getStyle()) return;
      for (const id of Object.values(LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, state, clock, preview]);
}
