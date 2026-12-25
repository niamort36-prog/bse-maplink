import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { RushState, Zone } from '@bse/shared';
import type { LonLat } from '../objects/geometry';
import { frontInput, frontLines, frontSeeds, type FrontInput } from '../rush/front';
import { zoneFront, zoneRing } from '../rush/zoneFront';
import { whenStyleReady } from './whenReady';
import { underZones } from './zonesLayer';
import { pulse } from './power';

const SOURCE = 'rush';
const LAYERS = {
  area: 'rush-front-area',
  fill: 'rush-sector-fill',
  outline: 'rush-sector-outline',
  current: 'rush-sector-current',
  frontCasing: 'rush-front-casing',
  front: 'rush-front',
  frontDash: 'rush-front-dash',
};
const BELOW = 'live-members-symbols';
const GOLD = '#FFD24D';
/** Durée du glissement du front quand une ligne tombe. */
const SLIDE_MS = 2_500;
const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);

/**
 * Ruée sur la carte (D87) : secteurs pris aux couleurs des attaquants, secteurs
 * à prendre en or qui pulsent, secteurs à venir en pointillé aux couleurs de la
 * défense, et la ligne de front entre les deux camps. Quand une ligne tombe, le
 * front glisse jusqu'à sa nouvelle place au lieu de sauter. Rattaché à une zone (D143),
 * il s'arrête à ses bords et chaque camp y remplit sa part. Retracé à chaque
 * changement de fond.
 */
export function useRushLayer(map: maplibregl.Map | null, state: RushState | null, zones: readonly Zone[], colors: { attackers: string; defenders: string }) {
  const data = useRef({ state, zones, colors });
  data.current = { state, zones, colors };
  const redrawRef = useRef<() => void>(() => {});
  /** Front affiché (pour glisser de l'ancien au nouveau). */
  const shown = useRef<FrontInput | null>(null);

  useEffect(() => {
    if (!map) return;
    let frame = 0;
    let from: FrontInput | null = null;
    let target: FrontInput | null = null;
    let started = 0;
    const blend = (a: FrontInput, b: FrontInput, k: number): FrontInput => ({
      baseZoneId: b.baseZoneId,
      sectors: b.sectors.map((sb) => {
        const sa = a.sectors.find((x) => x.zoneId === sb.zoneId) ?? sb;
        return { zoneId: sb.zoneId, shift: sa.shift + (sb.shift - sa.shift) * k, pull: sa.pull + (sb.pull - sa.pull) * k };
      }),
    });
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { state: s, zones: z, colors: c } = data.current;
      // Front : nouvelle cible ; si un secteur change de camp, il glisse pendant SLIDE_MS.
      const next = s?.enabled ? frontInput(s) : null;
      const prev = shown.current;
      const sameSet = !!prev && !!next && prev.baseZoneId === next.baseZoneId && prev.sectors.length === next.sectors.length && prev.sectors.every((x, i) => x.zoneId === next.sectors[i]!.zoneId);
      const slides = sameSet && next!.sectors.some((x, i) => Math.abs(x.shift - prev!.sectors[i]!.shift) > 1e-6);
      if (!next || !sameSet) {
        cancelAnimationFrame(frame);
        frame = 0;
        target = null;
        shown.current = next;
      } else if (frame && target && target.sectors.every((x, i) => x.shift === next!.sectors[i]!.shift)) {
        // Glissement en cours vers les mêmes camps : seule l'attraction change, il continue.
        target = next;
      } else if (slides) {
        from = prev;
        target = next;
        started = performance.now();
        cancelAnimationFrame(frame);
        const step = () => {
          const k = Math.min(1, (performance.now() - started) / SLIDE_MS);
          shown.current = blend(from!, target!, ease(k));
          draw();
          if (k < 1) frame = requestAnimationFrame(step);
          else {
            frame = 0;
            target = null;
          }
        };
        frame = requestAnimationFrame(step);
      } else if (!frame) shown.current = next;
      draw();
    };
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const { state: s, zones: z, colors: c } = data.current;
      const features: Array<{ type: 'Feature'; properties: Record<string, string | number>; geometry: { type: 'Polygon'; coordinates: LonLat[][] } | { type: 'MultiPolygon'; coordinates: LonLat[][][] } | { type: 'LineString'; coordinates: LonLat[] } }> = [];
      if (s?.enabled) {
        for (const sec of s.sectors) {
          const zone = z.find((x) => x.id === sec.zoneId);
          const r = zone && zoneRing(zone);
          if (!r) continue;
          const role = sec.capturedAt ? 'taken' : s.active.includes(sec.zoneId) ? 'current' : 'next';
          features.push({ type: 'Feature', properties: { role, color: role === 'taken' ? c.attackers : role === 'current' ? GOLD : c.defenders }, geometry: { type: 'Polygon', coordinates: [r] } });
        }
        if (shown.current) {
          const zone = s.frontZoneId ? z.find((x) => x.id === s.frontZoneId) : undefined;
          const { att, def } = frontSeeds(shown.current, z);
          const glued = zone ? zoneFront(zone, [att, def]) : null;
          glued?.areas.forEach((coordinates, i) => {
            if (coordinates.length && s.frontFill > 0) features.push({ type: 'Feature', properties: { role: 'area', color: i === 0 ? c.attackers : c.defenders, opacity: s.frontFill }, geometry: { type: 'MultiPolygon', coordinates } });
          });
          for (const line of glued ? glued.lines[0]! : frontLines(shown.current, z)) features.push({ type: 'Feature', properties: { role: 'front' }, geometry: { type: 'LineString', coordinates: line } });
        }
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
      const isSector = ['in', ['get', 'role'], ['literal', ['taken', 'current', 'next']]] as maplibregl.FilterSpecification;
      map.addLayer({ id: LAYERS.area, type: 'fill', source: SOURCE, filter: role('area'), paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'opacity'], 'fill-antialias': false } }, underZones(map));
      map.addLayer({ id: LAYERS.fill, type: 'fill', source: SOURCE, filter: isSector, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['==', ['get', 'role'], 'taken'], 0.22, ['==', ['get', 'role'], 'current'], 0.12, 0.05] } }, before);
      map.addLayer({ id: LAYERS.outline, type: 'line', source: SOURCE, filter: ['in', ['get', 'role'], ['literal', ['taken', 'next']]] as maplibregl.FilterSpecification, paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 2] } }, before);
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
    const stopPulse = pulse((on) => {
      if (map.getLayer(LAYERS.current)) map.setPaintProperty(LAYERS.current, 'line-opacity', on ? 1 : 0.35);
    }, 700, () => !!data.current.state?.enabled);
    return () => {
      stopPulse();
      cancelAnimationFrame(frame);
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
