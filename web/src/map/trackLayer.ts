import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { bearing, distance, formatDistance, type LonLat } from '../objects/geometry';
import { whenStyleReady } from './whenReady';

const SOURCE = 'track';
const LAYERS = { casing: 'track-casing', dash: 'track-dash', label: 'track-label' };
const FONT = '600 15px "JetBrains Mono", "Rajdhani", monospace';
const GREEN = '#4BE36B';

/** Texte du suivi : « 339 m · 316.5° ». */
export const trackText = (me: LonLat, target: LonLat) => `${formatDistance(distance(me, target))} · ${(bearing(me, target) % 360).toFixed(1)}°`;

/** Étiquette dessinée en image (les fonds n'ont pas de glyphes) : fond sombre, liseré vert. */
function labelImage(text: string, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = FONT.replace('15px', `${15 * ratio}px`);
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width + 22 * ratio);
  const h = Math.ceil(30 * ratio);
  c.width = w;
  c.height = h;
  ctx.fillStyle = 'rgba(10,15,15,0.92)';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2 * ratio;
  ctx.strokeRect(ratio, ratio, w - 2 * ratio, h - 2 * ratio);
  ctx.font = font;
  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + ratio);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * Suivi « bloodhound » (§4.7) sur la carte : trait pointillé vert sur noir de
 * soi à la cible, distance et azimut au milieu. Suit chaque nouvelle position.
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
        const text = trackText(a, b);
        const key = `track|${text}`;
        if (key !== imageKey) {
          if (imageKey && map.hasImage(imageKey)) map.removeImage(imageKey);
          if (!map.hasImage(key)) map.addImage(key, labelImage(text, ratio), { pixelRatio: ratio });
          imageKey = key;
        }
        features.push(
          { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [a, b] } },
          { type: 'Feature', properties: { icon: key }, geometry: { type: 'Point', coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] } },
        );
      }
      const data = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      // Au-dessus des objets, sous les joueurs : on voit encore la cible et soi-même.
      const before = map.getLayer('live-members-symbols') ? 'live-members-symbols' : undefined;
      map.addLayer({ id: LAYERS.casing, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#0A0F0F', 'line-width': 6 } }, before);
      map.addLayer({ id: LAYERS.dash, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': GREEN, 'line-width': 3.5, 'line-dasharray': [2, 1.6] } }, before);
      map.addLayer({ id: LAYERS.label, type: 'symbol', source: SOURCE, filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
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

  useEffect(() => {
    redrawRef.current();
  }, [map, me?.[0], me?.[1], target?.[0], target?.[1]]);
}
