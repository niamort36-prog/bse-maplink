import { useEffect } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { degreeGrid, gridSpacing, mgrsGrid } from '../tools/coords';
import { styleParsed, whenStyleReady } from './whenReady';

const SOURCE = 'mgrs-grid';
const LABELS = 'mgrs-grid-labels';
const LAYER = 'mgrs-grid-lines';
const LABEL_LAYER = 'mgrs-grid-labels';
const FONT = '500 12px "JetBrains Mono", "Rajdhani", monospace';

/** Les fonds sont sans glyphes : chaque nombre de la grille est une petite image. */
function labelImage(text: string, ratio: number): ImageData {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d')!;
  ctx.font = FONT.replace('12px', `${12 * ratio}px`);
  const w = Math.ceil(ctx.measureText(text).width + 8 * ratio);
  const h = Math.ceil(16 * ratio);
  c.width = w;
  c.height = h;
  ctx.font = FONT.replace('12px', `${12 * ratio}px`);
  ctx.fillStyle = 'rgba(10,15,15,0.75)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#FFD24D';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 0.5 * ratio);
  return ctx.getImageData(0, 0, w, h);
}

/**
 * Grille MGRS en surimpression (§4.2) : au kilomètre de près, aux 10 km de
 * loin, ou en degrés décimaux (D132) ; recalculée à chaque fin de déplacement. Numéros en bas et à gauche.
 */
export function useGridLayer(map: maplibregl.Map | null, enabled: boolean, format: 'mgrs' | 'dd') {
  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const remove = () => {
      for (const l of [LABEL_LAYER, LAYER]) if (map.getLayer(l)) map.removeLayer(l);
      for (const s of [SOURCE, LABELS]) if (map.getSource(s)) map.removeSource(s);
    };
    if (!enabled) {
      if (styleParsed(map)) remove();
      return;
    }
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const b = map.getBounds();
      const bounds = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
      const spacing = gridSpacing(map.getZoom());
      const lines = format === 'dd' ? degreeGrid(bounds, map.getZoom()) : spacing ? mgrsGrid(bounds, spacing) : [];
      const labels = lines.flatMap((l) => {
        // Le numéro se place là où la ligne entre dans la vue (bas pour les abscisses, gauche pour les ordonnées).
        const inView = l.coordinates.filter(([lon, lat]) => lon >= bounds.west && lon <= bounds.east && lat >= bounds.south && lat <= bounds.north);
        if (inView.length === 0) return [];
        const at = l.axis === 'easting' ? inView.reduce((p, q) => (q[1] < p[1] ? q : p)) : inView.reduce((p, q) => (q[0] < p[0] ? q : p));
        const key = `grid-${l.label}`;
        if (!map.hasImage(key)) map.addImage(key, labelImage(l.label, ratio), { pixelRatio: ratio });
        return [{ type: 'Feature' as const, properties: { icon: key, axis: l.axis }, geometry: { type: 'Point' as const, coordinates: at } }];
      });
      const lineData = { type: 'FeatureCollection' as const, features: lines.map((l) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: l.coordinates } })) };
      const labelData = { type: 'FeatureCollection' as const, features: labels };
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(lineData);
        (map.getSource(LABELS) as maplibregl.GeoJSONSource).setData(labelData);
        return;
      }
      // Sous les objets et les joueurs : la grille est un repère, pas une information.
      const before = ['map-objects-fill', 'live-members-symbols'].find((l) => map.getLayer(l));
      map.addSource(SOURCE, { type: 'geojson', data: lineData });
      map.addSource(LABELS, { type: 'geojson', data: labelData });
      map.addLayer({ id: LAYER, type: 'line', source: SOURCE, paint: { 'line-color': '#FFD24D', 'line-width': 1, 'line-opacity': 0.65 } }, before);
      map.addLayer(
        {
          id: LABEL_LAYER,
          type: 'symbol',
          source: LABELS,
          layout: {
            'icon-image': ['get', 'icon'],
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
            'icon-anchor': ['match', ['get', 'axis'], 'easting', 'bottom', 'left'],
            // À l'écart du bord : le cadre du sandbox rognerait les chiffres.
            'icon-offset': ['match', ['get', 'axis'], 'easting', ['literal', [0, -8]], ['literal', [8, 0]]],
          },
        },
        before,
      );
    };
    map.on('moveend', draw);
    map.on('style.load', draw);
    draw();
    return () => {
      map.off('moveend', draw);
      map.off('style.load', draw);
    };
  }, [map, enabled, format]);
}
