import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { bearing, distance, formatBearing, formatDistance, type LonLat } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { whenStyleReady } from './whenReady';

const SOURCE = 'track';
const LAYERS = { casing: 'track-casing', dash: 'track-dash', ring: 'track-ring', label: 'track-label' };
/** Charte BSE (ui/theme.css) : or sur fond sombre, titres condensés, données en mono. */
const GOLD = '#C9A23A';
const DARK = '#0A0F0F';
const NAV_FONT = '"Sofia Sans Condensed", "Rajdhani", sans-serif';
const DATA_FONT = '"JetBrains Mono", monospace';

/** Distance et azimut du suivi. */
export function trackFigures(me: LonLat, target: LonLat) {
  const { distanceUnit, angleUnit } = useSettings.getState();
  const b = bearing(me, target);
  // Degrés seuls : au dixième, comme avant ; sinon l'unité choisie (D74).
  return { distance: formatDistance(distance(me, target), distanceUnit), azimuth: angleUnit === 'deg' ? `${(b % 360).toFixed(1)}°` : formatBearing(b, angleUnit) };
}
/** Texte du suivi : « 339 m · 316.5° ». */
export const trackText = (me: LonLat, target: LonLat) => {
  const f = trackFigures(me, target);
  return `${f.distance} · ${f.azimuth}`;
};

/**
 * Plaque BSE dessinée en image (les fonds n'ont pas de glyphes) : fond sombre,
 * barre d'or à gauche comme les panneaux de l'app, distance en or condensé,
 * azimut en chiffres mono.
 */
function labelImage(dist: string, azimuth: string, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const big = `700 ${17 * ratio}px ${NAV_FONT}`;
  const small = `500 ${13 * ratio}px ${DATA_FONT}`;
  const distText = dist.toUpperCase();
  ctx.font = big;
  const wDist = ctx.measureText(distText).width;
  ctx.font = small;
  const wAz = ctx.measureText(azimuth).width;
  const bar = 4 * ratio;
  const pad = 9 * ratio;
  const gap = 10 * ratio;
  const w = Math.ceil(bar + pad + wDist + gap + wAz + pad);
  const h = Math.ceil(30 * ratio);
  c.width = w;
  c.height = h;
  ctx.fillStyle = 'rgba(10,15,15,0.92)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(201,162,58,0.45)';
  ctx.lineWidth = ratio;
  ctx.strokeRect(ratio / 2, ratio / 2, w - ratio, h - ratio);
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, 0, bar, h);
  ctx.textBaseline = 'middle';
  ctx.font = big;
  ctx.fillText(distText, bar + pad, h / 2 + ratio);
  ctx.font = small;
  ctx.fillStyle = '#E8E4D8';
  ctx.fillText(azimuth, bar + pad + wDist + gap, h / 2 + ratio);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * Suivi « bloodhound » (§4.7) sur la carte, en charte BSE : trait pointillé
 * or sur liseré sombre de soi à la cible, anneau d'or sur la cible, plaque
 * distance / azimut au milieu. Suit chaque nouvelle position.
 */
export function useTrackLayer(map: maplibregl.Map | null, me: LonLat | null, target: LonLat | null) {
  const state = useRef({ me, target });
  state.current = { me, target };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    let imageKey: string | null = null;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { me: a, target: b } = state.current;
      const features: Array<Record<string, unknown>> = [];
      if (a && b) {
        const f = trackFigures(a, b);
        const key = `track|${f.distance}|${f.azimuth}`;
        if (key !== imageKey) {
          if (imageKey && map.hasImage(imageKey)) map.removeImage(imageKey);
          if (!map.hasImage(key)) map.addImage(key, labelImage(f.distance, f.azimuth, ratio), { pixelRatio: ratio });
          imageKey = key;
        }
        features.push(
          { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [a, b] } },
          { type: 'Feature', properties: { icon: key }, geometry: { type: 'Point', coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } },
          { type: 'Feature', properties: { ring: true }, geometry: { type: 'Point', coordinates: b } },
        );
      }
      const data = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      // Au-dessus des objets, sous les joueurs : on voit encore la cible et soi-même.
      const before = map.getLayer('live-members-symbols') ? 'live-members-symbols' : undefined;
      // Trait or sur liseré sombre (lisible sur plan comme sur satellite), anneau d'or autour de la cible.
      map.addLayer({ id: LAYERS.casing, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': DARK, 'line-width': 5, 'line-opacity': 0.85 } }, before);
      map.addLayer({ id: LAYERS.dash, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': GOLD, 'line-width': 2.5, 'line-dasharray': [4, 2.5] } }, before);
      map.addLayer({ id: LAYERS.ring, type: 'circle', source: SOURCE, filter: ['has', 'ring'], paint: { 'circle-radius': 16, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': GOLD, 'circle-stroke-width': 2.5 } }, before);
      map.addLayer({ id: LAYERS.label, type: 'symbol', source: SOURCE, filter: ['has', 'icon'], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    };
    const restyle = () => {
      imageKey = null;
      redraw();
    };
    map.on('style.load', restyle);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', restyle);
      for (const l of Object.values(LAYERS)) if (map.getLayer(l)) map.removeLayer(l);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    };
  }, [map]);

  // Changement d'unité dans les réglages : la plaque se redessine aussitôt.
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useSettings((s) => s.angleUnit);
  useEffect(() => {
    redrawRef.current();
  }, [map, me?.[0], me?.[1], target?.[0], target?.[1], distanceUnit, angleUnit]);
}
