import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { buildMapSymbols, specKey } from '../live/features';
import { renderSymbol } from '../live/symbolImage';
import { objectImageKey, renderObjectImage } from '../objects/render';
import type { Ghosts } from '../sandbox/useWaitingGame';
import { toFeatures } from './objectsLayer';
import { visibleInterval } from './power';
import { whenStyleReady } from './whenReady';
import { zoneShape } from './zonesLayer';

/** Identifiants communs à toutes les zones, à tous les alliés : on les masque d'un bloc à l'impression (D127). */
export const GHOST_ZONES = 'zones';
export const GHOST_ALLIES = 'allies';
const SHAPES = 'ghost-shapes';
const POINTS = 'ghost-points';
/** Sous les créations du sandbox, qui passent toujours devant. */
const BELOW = ['map-objects-fill', 'live-members-symbols'];
const RING = 'ghost-ring';
const OPACITY = 0.55;

type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };
const collection = (features: Feature[]) => ({ type: 'FeatureCollection', features }) as maplibregl.GeoJSONSourceSpecification['data'];

/** Cercle en pointillé autour d'un allié ou d'un marqueur : il vient de la partie, pas du plan. */
function ringImage(ratio: number): ImageData {
  const size = Math.ceil(58 * ratio);
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.setLineDash([5 * ratio, 4 * ratio]);
  for (const [width, color] of [[4, 'rgba(10,15,15,0.8)'], [2, '#F2F2F2']] as const) {
    ctx.lineWidth = width * ratio;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 3 * ratio, 0, Math.PI * 2);
    ctx.stroke();
  }
  return ctx.getImageData(0, 0, size, size);
}

/** La partie derrière son sandbox (D126) : alliés, marqueurs, dessins et zones, estompés et en pointillé. Pas touchables. */
export function useGhostLayer(map: maplibregl.Map | null, ghosts: Ghosts | null, clockSkew: number) {
  const state = useRef({ ghosts, clockSkew });
  state.current = { ghosts, clockSkew };
  const redrawRef = useRef<() => void>(() => {});
  const active = ghosts !== null;

  useEffect(() => {
    if (!map || !active) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { ghosts: g, clockSkew: skew } = state.current;
      if (!g) return;
      if (!map.hasImage(RING)) map.addImage(RING, ringImage(ratio), { pixelRatio: ratio });
      for (const o of g.objects) {
        const key = objectImageKey(o);
        if (map.hasImage(key)) continue;
        const image = renderObjectImage(o, ratio, () => redrawRef.current());
        if (image) map.addImage(key, image, { pixelRatio: ratio });
      }
      const drawn = toFeatures(g.objects.filter((o) => map.hasImage(objectImageKey(o))), null) as unknown as Record<'shapes' | 'points', { features: Feature[] }>;
      const shapes: Feature[] = [
        ...g.zones.map((z) => ({ type: 'Feature' as const, properties: { id: GHOST_ZONES, color: z.style.color, width: 2, fill: false }, geometry: zoneShape(z).geometry })),
        ...drawn.shapes.features,
      ];
      const symbols = g.snapshot ? buildMapSymbols(g.snapshot, map.getZoom(), g.viewer, Date.now() + skew) : [];
      for (const s of symbols) {
        const key = specKey(s.spec);
        if (map.hasImage(key)) continue;
        const { image, pixelRatio } = renderSymbol(s.spec, ratio);
        map.addImage(key, image, { pixelRatio });
      }
      const points: Feature[] = [
        ...drawn.points.features.map((f) => ({ ...f, properties: { id: f.properties.id, icon: f.properties.icon, ring: !!f.properties.raise } })),
        ...symbols.map((s) => ({ type: 'Feature' as const, properties: { id: GHOST_ALLIES, icon: specKey(s.spec), ring: true }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })),
      ];
      const source = map.getSource(SHAPES) as maplibregl.GeoJSONSource | undefined;
      if (source) {
        source.setData(collection(shapes));
        (map.getSource(POINTS) as maplibregl.GeoJSONSource).setData(collection(points));
        return;
      }
      const before = BELOW.find((l) => map.getLayer(l));
      map.addSource(SHAPES, { type: 'geojson', data: collection(shapes) });
      map.addSource(POINTS, { type: 'geojson', data: collection(points) });
      map.addLayer({ id: 'ghost-fill', type: 'fill', source: SHAPES, filter: ['==', ['get', 'fill'], true], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['*', OPACITY, ['get', 'fillOpacity']] } }, before);
      map.addLayer({ id: 'ghost-line', type: 'line', source: SHAPES, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': OPACITY, 'line-dasharray': [1.5, 1.5] } }, before);
      const layout = { 'icon-allow-overlap': true, 'icon-ignore-placement': true };
      map.addLayer({ id: 'ghost-icons', type: 'symbol', source: POINTS, layout: { ...layout, 'icon-image': ['get', 'icon'] }, paint: { 'icon-opacity': OPACITY } }, before);
      map.addLayer({ id: 'ghost-rings', type: 'symbol', source: POINTS, filter: ['==', ['get', 'ring'], true], layout: { ...layout, 'icon-image': RING }, paint: { 'icon-opacity': 0.8 } }, before);
    };
    map.on('style.load', redraw);
    map.on('zoomend', redraw);
    const stopTick = visibleInterval(redraw, 10_000);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      stopTick();
      map.off('style.load', redraw);
      map.off('zoomend', redraw);
    };
  }, [map, active]);

  useEffect(() => redrawRef.current(), [map, ghosts]);
}
