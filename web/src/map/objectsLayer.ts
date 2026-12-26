import { useEffect, useRef } from 'react';
import { whenStyleReady } from './whenReady';
import type * as maplibregl from 'maplibre-gl';
import { anchorOf, arrowHead, axisArrow, circlePolygon } from '../objects/geometry';
import type { ShownObject } from '../objects/outbox';
import { objectImageKey, renderObjectImage } from '../objects/render';
import { ensurePatternImages, patternFillLayer, patternLineLayer, patternProps } from './patterns';

const SHAPES = 'map-objects-shapes';
const POINTS = 'map-objects-points';
const LAYERS = {
  fill: 'map-objects-fill',
  fillPattern: 'map-objects-fill-pattern',
  line: 'map-objects-line',
  linePattern: 'map-objects-line-pattern',
  dashed: 'map-objects-line-dashed',
  hit: 'map-objects-line-hit',
  selected: 'map-objects-selected',
  /** Anneau des marqueurs choisis (D168). */
  ring: 'map-objects-ring-selected',
  points: 'map-objects-points',
  /** Marqueurs et photos : surélevés en 3D (D78), à part des étiquettes des dessins qui restent au sol. */
  markers: 'map-objects-markers',
};
/** Les objets passent sous les symboles des joueurs. */
const BELOW = 'live-members-symbols';

type Data = maplibregl.GeoJSONSourceSpecification['data'];
type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: { type: string; coordinates: unknown } };

export function toFeatures(objects: readonly ShownObject[], selected: readonly string[] | null) {
  const shapes: Feature[] = [];
  const points: Feature[] = [];
  for (const o of objects) {
    const s = o.style;
    const props = { id: o.id, color: s.color, width: s.width, dashed: s.dashed, fill: s.fill, fillOpacity: s.fillOpacity, selected: selected?.includes(o.id) ?? false, ...patternProps(s) };
    const g = o.geometry;
    if ((o.kind === 'marker' || o.kind === 'photo') && g.type === 'Point') {
      points.push({ type: 'Feature', properties: { id: o.id, icon: objectImageKey(o), raise: true, selected: props.selected }, geometry: g });
      continue;
    }
    let anchor: [number, number] = [0, 0];
    if (o.kind === 'circle' && g.type === 'Point') {
      const ring = circlePolygon(g.coordinates, s.radius ?? 10);
      shapes.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [ring] } });
      anchor = g.coordinates;
    } else if (g.type === 'Polygon') {
      shapes.push({ type: 'Feature', properties: props, geometry: g });
      anchor = anchorOf(g.coordinates[0]!);
    } else if (g.type === 'LineString' && o.kind === 'arrow' && s.arrowStyle === 'axis') {
      const outline = axisArrow(g.coordinates);
      shapes.push({ type: 'Feature', properties: { ...props, fill: false }, geometry: { type: 'LineString', coordinates: outline ?? g.coordinates } });
      anchor = anchorOf(g.coordinates);
    } else if (g.type === 'LineString') {
      shapes.push({ type: 'Feature', properties: { ...props, fill: false }, geometry: g });
      if (o.kind === 'arrow') {
        const head = arrowHead(g.coordinates);
        if (head) shapes.push({ type: 'Feature', properties: { ...props, dashed: false, fill: true, fillOpacity: 1, lp: '', fp: '' }, geometry: { type: 'Polygon', coordinates: [head] } });
      }
      anchor = anchorOf(g.coordinates);
    }
    points.push({ type: 'Feature', properties: { id: o.id, icon: objectImageKey(o) }, geometry: { type: 'Point', coordinates: anchor } });
  }
  return {
    shapes: { type: 'FeatureCollection', features: shapes } as Data,
    points: { type: 'FeatureCollection', features: points } as Data,
  };
}

/** Marqueurs et dessins (§4.5, §4.6), retracés à chaque changement de fond. */
export function useObjectsLayer(map: maplibregl.Map | null, objects: readonly ShownObject[], selected: readonly string[] | null, onSelect: (id: string | null, at: { x: number; y: number }) => void) {
  const state = useRef({ objects, selected, onSelect });
  state.current = { objects, selected, onSelect };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { objects: list, selected: sel } = state.current;
      for (const o of list) {
        const key = objectImageKey(o);
        if (map.hasImage(key)) continue;
        const image = renderObjectImage(o, ratio, () => redrawRef.current());
        if (image) map.addImage(key, image, { pixelRatio: ratio });
      }
      ensurePatternImages(map, list.map((o) => o.style), ratio);
      const data = toFeatures(list.filter((o) => o.kind !== 'marker' || map.hasImage(objectImageKey(o))), sel);
      const shapes = map.getSource(SHAPES) as maplibregl.GeoJSONSource | undefined;
      if (shapes) {
        shapes.setData(data.shapes);
        (map.getSource(POINTS) as maplibregl.GeoJSONSource).setData(data.points);
        return;
      }
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      map.addSource(SHAPES, { type: 'geojson', data: data.shapes });
      map.addSource(POINTS, { type: 'geojson', data: data.points });
      map.addLayer(
        { id: LAYERS.fill, type: 'fill', source: SHAPES, filter: ['all', ['==', ['get', 'fill'], true], ['==', ['get', 'fp'], '']], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'fillOpacity'] } },
        before,
      );
      map.addLayer(patternFillLayer(LAYERS.fillPattern, SHAPES), before);
      map.addLayer(
        {
          id: LAYERS.selected,
          type: 'line',
          source: SHAPES,
          filter: ['==', ['get', 'selected'], true],
          paint: { 'line-color': '#FFFFFF', 'line-width': ['+', ['get', 'width'], 6], 'line-opacity': 0.6 },
        },
        before,
      );
      map.addLayer(
        { id: LAYERS.line, type: 'line', source: SHAPES, filter: ['all', ['!=', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'] } },
        before,
      );
      map.addLayer(
        { id: LAYERS.dashed, type: 'line', source: SHAPES, filter: ['all', ['==', ['get', 'dashed'], true], ['==', ['get', 'lp'], '']], paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-dasharray': [2, 1.5] } },
        before,
      );
      map.addLayer(patternLineLayer(LAYERS.linePattern, SHAPES), before);
      // Cible tactile large et invisible : un trait de 3 px est impossible à toucher au doigt.
      map.addLayer({ id: LAYERS.hit, type: 'line', source: SHAPES, paint: { 'line-color': '#000', 'line-width': 22, 'line-opacity': 0 } }, before);
      map.addLayer(
        { id: LAYERS.points, type: 'symbol', source: POINTS, filter: ['!', ['has', 'raise']], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
        before,
      );
      map.addLayer(
        { id: LAYERS.ring, type: 'circle', source: POINTS, filter: ['==', ['get', 'selected'], true], paint: { 'circle-radius': 24, 'circle-color': '#C9A23A', 'circle-opacity': 0.25, 'circle-stroke-color': '#C9A23A', 'circle-stroke-width': 3 } },
        before,
      );
      map.addLayer(
        { id: LAYERS.markers, type: 'symbol', source: POINTS, filter: ['has', 'raise'], layout: { 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
        before,
      );
    };

    const clickable = [LAYERS.markers, LAYERS.points, LAYERS.hit, LAYERS.fill, LAYERS.fillPattern];
    const click = (e: maplibregl.MapMouseEvent) => {
      const layers = clickable.filter((l) => map.getLayer(l));
      const hit = layers.length ? map.queryRenderedFeatures(e.point, { layers })[0] : undefined;
      const id = (hit?.properties?.id as string | undefined) ?? null;
      if (id || state.current.selected?.length) state.current.onSelect(id, { x: e.point.x, y: e.point.y });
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
  }, [map, objects, selected]);
}
