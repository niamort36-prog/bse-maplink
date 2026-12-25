import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { gridGeometry, gridLayout, type GridLabel, type Zone } from '@bse/shared';
import { anchorOf, circlePolygon } from '../objects/geometry';
import { whenStyleReady } from './whenReady';
import { ensurePatternImages, patternFillLayer, patternLineLayer, patternProps } from './patterns';
import { visibleInterval } from './power';

const SOURCE = 'zones';
const LABELS = 'zones-labels';
const LAYERS = { fill: 'zones-fill', fillPattern: 'zones-fill-pattern', linePattern: 'zones-line-pattern', line: 'zones-line', dashed: 'zones-line-dashed', selected: 'zones-selected', hit: 'zones-hit', labels: 'zones-labels', flash: 'zones-flash' };
/** Les zones passent sous les objets et les joueurs : c'est le décor du terrain. */
const BELOW = ['map-objects-fill', 'live-members-symbols'];
/** Couche sous laquelle glisser le terrain tenu par chaque camp (D143) : zones, noms et dessins restent lisibles. */
export const underZones = (map: maplibregl.Map): string | undefined => [LAYERS.fill, ...BELOW].find((l) => map.getLayer(l));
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

/** Repère du quadrillage (lettre ou chiffre) : pastille de la couleur de la zone, texte contrasté. */
function gridLabelImage(text: string, color: string, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  const font = FONT.replace('13px', `${13 * ratio}px`);
  ctx.font = font;
  const h = Math.ceil(18 * ratio);
  const w = Math.max(h, Math.ceil(ctx.measureText(text).width + 8 * ratio));
  c.width = w;
  c.height = h;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  ctx.fillStyle = 0.299 * r! + 0.587 * g! + 0.114 * b! > 150 ? '#0A0F0F' : '#FFFFFF';
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 0.5 * ratio);
  return ctx.getImageData(0, 0, w, h);
}

/** Chaque repère se colle à l'extérieur de son bord. */
const LABEL_ANCHOR: Record<GridLabel['side'], string> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/** Quadrillage d'une zone `grid`, ou null (taille absente). */
export function zoneGrid(z: Zone) {
  if (z.type !== 'grid' || !z.style.gridSize || z.geometry.type !== 'Polygon') return null;
  const layout = gridLayout(z.geometry.coordinates[0]!, z.style.gridSize);
  return { layout, ...gridGeometry(layout) };
}

/** Géométrie affichée et point d'étiquette d'une zone. */
export function zoneShape(z: Zone): { geometry: Feature['geometry']; anchor: [number, number] } {
  const g = z.geometry;
  const grid = zoneGrid(z);
  if (grid) {
    // Le contour suit les carrés entiers ; le nom se place au-dessus du coin nord-ouest, à côté des lettres.
    const { west, north, dLon, dLat, cols, rows } = grid.layout;
    const east = west + cols * dLon;
    const south = north - rows * dLat;
    return { geometry: { type: 'Polygon', coordinates: [[[west, north], [east, north], [east, south], [west, south], [west, north]]] }, anchor: [west, north] };
  }
  if (z.shape === 'circle' && g.type === 'Point') return { geometry: { type: 'Polygon', coordinates: [circlePolygon(g.coordinates, z.style.radius ?? 10)] }, anchor: g.coordinates };
  if (g.type === 'Polygon') return { geometry: g, anchor: anchorOf(g.coordinates[0]!) };
  if (g.type === 'LineString') return { geometry: g, anchor: anchorOf(g.coordinates) };
  return { geometry: g, anchor: g.coordinates as [number, number] };
}

/** Zones (§3.3), retracées à chaque changement de fond. `onSelect` : l'orga touche une zone pour l'éditer. */
/**
 * `flash` : zones dont le contour clignote (alerte reçue, ex. escorte). Le clignotement
 * s'arrête quand l'appelant les retire de la liste.
 */
export function useZonesLayer(
  map: maplibregl.Map | null,
  zones: readonly Zone[],
  selected: string | null = null,
  onSelect?: (id: string | null) => void,
  flash: readonly string[] = NO_FLASH,
) {
  const state = useRef({ zones, selected, onSelect, flash });
  state.current = { zones, selected, onSelect, flash };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { zones: list, selected: sel, flash: fl } = state.current;
      const shapes: Feature[] = [];
      const labels: Feature[] = [];
      for (const z of list) {
        const { geometry, anchor } = zoneShape(z);
        const area = z.shape !== 'line';
        shapes.push({ type: 'Feature', properties: { id: z.id, color: z.style.color, width: z.style.width, dashed: z.style.dashed, fill: area, fillOpacity: z.style.fillOpacity, selected: z.id === sel, flashing: fl.includes(z.id), ...patternProps(z.style) }, geometry });
        const grid = zoneGrid(z);
        const named = z.name !== ''; // nom caché aux joueurs : pas d'étiquette
        // Le nom d'un quadrillage prend la même pastille que ses repères (souvent sombre : lisible sur le fond).
        const key = grid ? `grid|${z.name}|${z.style.color}` : zoneLabelKey(z);
        if (named && !map.hasImage(key)) map.addImage(key, grid ? gridLabelImage(z.name, z.style.color, ratio) : labelImage(z, ratio), { pixelRatio: ratio });
        if (named) labels.push({ type: 'Feature', properties: { id: z.id, icon: key, anchor: grid ? 'bottom-right' : 'center' }, geometry: { type: 'Point', coordinates: anchor } });
        if (grid) {
          // Lignes intérieures fines, sans motif ; elles ne servent pas à sélectionner la zone.
          const thin = { id: z.id, color: z.style.color, width: Math.max(1, z.style.width / 2), dashed: false, fill: false, fillOpacity: 0, selected: false, grid: true, lp: '', lpw: 0, fp: '', fpo: 0 };
          for (const line of grid.lines) shapes.push({ type: 'Feature', properties: thin, geometry: { type: 'LineString', coordinates: line } });
          for (const l of grid.labels) {
            const gk = `grid|${l.text}|${z.style.color}`;
            if (!map.hasImage(gk)) map.addImage(gk, gridLabelImage(l.text, z.style.color, ratio), { pixelRatio: ratio });
            labels.push({ type: 'Feature', properties: { id: z.id, icon: gk, anchor: LABEL_ANCHOR[l.side] }, geometry: { type: 'Point', coordinates: l.at } });
          }
        }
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
      map.addLayer({ id: LAYERS.flash, type: 'line', source: SOURCE, filter: ['==', ['get', 'flashing'], true], paint: { 'line-color': ['get', 'color'], 'line-width': ['+', ['get', 'width'], 8], 'line-opacity': 0 } }, before);
      map.addLayer({ id: LAYERS.line, type: 'line', source: SOURCE, filter: ['all', ['!=', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } }, before);
      map.addLayer({ id: LAYERS.dashed, type: 'line', source: SOURCE, filter: ['all', ['==', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-dasharray': [3, 2] } }, before);
      map.addLayer(patternLineLayer(LAYERS.linePattern, SOURCE), before);
      map.addLayer({ id: LAYERS.hit, type: 'line', source: SOURCE, filter: ['!=', ['get', 'grid'], true], paint: { 'line-color': '#000', 'line-width': 22, 'line-opacity': 0 } }, before);
      map.addLayer({ id: LAYERS.labels, type: 'symbol', source: LABELS, layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': ['coalesce', ['get', 'anchor'], 'center'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, before);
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
  }, [map, zones, selected, flash]);

  // Clignotement : contour épais à la couleur de la zone, allumé puis éteint, tant qu'elle est signalée.
  const flashing = flash.length > 0;
  useEffect(() => {
    if (!map || !flashing) return;
    let on = false;
    const set = (v: number) => {
      if (map.getLayer(LAYERS.flash)) map.setPaintProperty(LAYERS.flash, 'line-opacity', v);
    };
    // Alerte : elle clignote même en économie, mais pas page cachée.
    const stop = visibleInterval(() => {
      on = !on;
      set(on ? 0.9 : 0);
    }, 400);
    return () => {
      stop();
      set(0);
    };
  }, [map, flashing]);
}

const NO_FLASH: readonly string[] = [];
