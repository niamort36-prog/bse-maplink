import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { Zone } from '@bse/shared';
import { anchorOf, circlePolygon } from '../objects/geometry';
import { whenStyleReady } from './whenReady';
import { ensurePatternImages, patternFillLayer, patternLineLayer, patternProps } from './patterns';

const SOURCE = 'zones';
const LABELS = 'zones-labels';
const LAYERS = { fill: 'zones-fill', fillPattern: 'zones-fill-pattern', linePattern: 'zones-line-pattern', line: 'zones-line', dashed: 'zones-line-dashed', selected: 'zones-selected', hit: 'zones-hit', labels: 'zones-labels' };
/** Les zones passent sous les objets et les joueurs : c'est le décor du terrain. */
const BELOW = ['map-objects-fill', 'live-members-symbols'];
const FONT = '700 13px "Rajdhani", "Sofia Sans Condensed", sans-serif';

type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };

export const zoneLabelKey = (z: Zone) => `zone|${z.name}|${z.style.color}`;

function labelImage(z: Zone, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = FONT.replace('13px', `${13 * ratio}px`);
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(z.name).width + 8 * ratio);
  const h = Math.ceil(18 * ratio);
  c.width = w;
  c.height = h;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3 * ratio;
  ctx.strokeStyle = 'rgba(10,15,15,0.9)';
  ctx.strokeText(z.name, w / 2, h / 2);
  ctx.fillStyle = z.style.color;
  ctx.fillText(z.name, w / 2, h / 2);
  return ctx.getImageData(0, 0, w, h);
}

/** Géométrie affichée et point d'étiquette d'une zone. */
export function zoneShape(z: Zone): { geometry: Feature['geometry']; anchor: [number, number] } {
  const g = z.geometry;
  if (z.shape === 'circle' && g.type === 'Point') return { geometry: { type: 'Polygon', coordinates: [circlePolygon(g.coordinates, z.style.radius ?? 10)] }, anchor: g.coordinates };
  if (g.type === 'Polygon') return { geometry: g, anchor: anchorOf(g.coordinates[0]!) };
  if (g.type === 'LineString') return { geometry: g, anchor: anchorOf(g.coordinates) };
  return { geometry: g, anchor: g.coordinates as [number, number] };
}

/** Zones (§3.3), retracées à chaque changement de fond. `onSelect` : l'orga touche une zone pour l'éditer. */
export function useZonesLayer(map: maplibregl.Map | null, zones: readonly Zone[], selected: string | null = null, onSelect?: (id: string | null) => void) {
  const state = useRef({ zones, selected, onSelect });
  state.current = { zones, selected, onSelect };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { zones: list, selected: sel } = state.current;
      const shapes: Feature[] = [];
      const labels: Feature[] = [];
      for (const z of list) {
        const { geometry, anchor } = zoneShape(z);
        const area = z.shape !== 'line';
        shapes.push({ type: 'Feature', properties: { id: z.id, color: z.style.color, width: z.style.width, dashed: z.style.dashed, fill: area, fillOpacity: z.style.fillOpacity, selected: z.id === sel, ...patternProps(z.style) }, geometry });
        const key = zoneLabelKey(z);
        if (!map.hasImage(key)) map.addImage(key, labelImage(z, ratio), { pixelRatio: ratio });
        labels.push({ type: 'Feature', properties: { id: z.id, icon: key }, geometry: { type: 'Point', coordinates: anchor } });
      }
      ensurePatternImages(map, list.map((z) => ({ ...z.style, fill: z.shape !== 'line' })), ratio);
      const shapeData = { type: 'FeatureCollection', features: shapes } as maplibregl.GeoJSONSourceSpecification['data'];
      const labelData = { type: 'FeatureCollection', features: labels } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(shapeData);
        (map.getSource(LABELS) as maplibregl.GeoJSONSource).setData(labelData);
        return;
      }
      const before = BELOW.find((l) => map.getLayer(l));
      map.addSource(SOURCE, { type: 'geojson', data: shapeData });
      map.addSource(LABELS, { type: 'geojson', data: labelData });
      map.addLayer({ id: LAYERS.fill, type: 'fill', source: SOURCE, filter: ['all', ['==', ['get', 'fill'], true], ['==', ['get', 'fp'], '']], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'fillOpacity'] } }, before);
      map.addLayer(patternFillLayer(LAYERS.fillPattern, SOURCE), before);
      map.addLayer({ id: LAYERS.selected, type: 'line', source: SOURCE, filter: ['==', ['get', 'selected'], true], paint: { 'line-color': '#FFFFFF', 'line-width': ['+', ['get', 'width'], 6], 'line-opacity': 0.6 } }, before);
      map.addLayer({ id: LAYERS.line, type: 'line', source: SOURCE, filter: ['all', ['!=', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } }, before);
      map.addLayer({ id: LAYERS.dashed, type: 'line', source: SOURCE, filter: ['all', ['==', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-dasharray': [3, 2] } }, before);
      map.addLayer(patternLineLayer(LAYERS.linePattern, SOURCE), before);
      map.addLayer({ id: LAYERS.hit, type: 'line', source: SOURCE, paint: { 'line-color': '#000', 'line-width': 22, 'line-opacity': 0 } }, before);
      map.addLayer({ id: LAYERS.labels, type: 'symbol', source: LABELS, layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, before);
    };
    // Sélection au bord ou sur l'étiquette (l'intérieur reste libre pour poser des objets).
    const click = (e: maplibregl.MapMouseEvent) => {
      const cb = state.current.onSelect;
      if (!cb) return;
      const layers = [LAYERS.labels, LAYERS.hit].filter((l) => map.getLayer(l));
      const hit = layers.length ? map.queryRenderedFeatures(e.point, { layers })[0] : undefined;
      cb((hit?.properties?.id as string | undefined) ?? null);
    };
    map.on('style.load', redraw);
    map.on('click', click);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      map.off('click', click);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, zones, selected]);
}
