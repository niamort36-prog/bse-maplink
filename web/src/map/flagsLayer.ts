import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { Flag } from '@bse/shared';
import { flagArrows, flagColor, capturableBy, type FlagViewer } from '../flags/model';
import { whenStyleReady } from './whenReady';

const POINTS = 'flags';
const ARROWS = 'flag-arrows';
const LAYERS = { arrowCasing: 'flag-arrows-casing', headCasing: 'flag-arrows-head-casing', arrowLine: 'flag-arrows-line', arrowOpen: 'flag-arrows-open', arrowHead: 'flag-arrows-head', ring: 'flags-ring', icon: 'flags-icon' };
const FONT = '"Rajdhani", "Sofia Sans Condensed", sans-serif';
/** Au-dessus des objets et des zones, sous les joueurs. */
const BELOW = 'live-members-symbols';

/**
 * Image d'un drapeau : mât, fanion à la couleur de l'équipe (gris neutre),
 * cadenas s'il est verrouillé, nom dessous. Les fonds n'ont pas de glyphes :
 * le texte est dessiné ici avec les polices embarquées.
 */
function flagImage(name: string, color: string, locked: boolean, r: number): { data: ImageData; height: number } {
  const ctx0 = document.createElement('canvas').getContext('2d')!;
  ctx0.font = `700 ${13 * r}px ${FONT}`;
  const tw = ctx0.measureText(name).width;
  const w = Math.ceil(Math.max(40 * r, tw + 12 * r));
  const h = Math.ceil(58 * r);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const cx = w / 2;
  const base = 36 * r;
  // Mât.
  g.strokeStyle = '#0A0F0F';
  g.lineWidth = 4 * r;
  g.beginPath();
  g.moveTo(cx - 8 * r, 3 * r);
  g.lineTo(cx - 8 * r, base);
  g.stroke();
  g.strokeStyle = '#E8E8E8';
  g.lineWidth = 2 * r;
  g.stroke();
  // Fanion.
  g.fillStyle = color;
  g.strokeStyle = '#0A0F0F';
  g.lineWidth = 1.5 * r;
  g.beginPath();
  g.moveTo(cx - 7 * r, 3 * r);
  g.lineTo(cx + 14 * r, 11 * r);
  g.lineTo(cx - 7 * r, 20 * r);
  g.closePath();
  g.fill();
  g.stroke();
  // Pied.
  g.fillStyle = '#0A0F0F';
  g.beginPath();
  g.ellipse(cx - 8 * r, base, 6 * r, 2.5 * r, 0, 0, Math.PI * 2);
  g.fill();
  if (locked) {
    // Cadenas au trait, en haut à droite.
    const x = cx + 10 * r;
    const y = 22 * r;
    g.fillStyle = 'rgba(10,15,15,0.9)';
    g.fillRect(x - 6 * r, y - 1 * r, 12 * r, 10 * r);
    g.strokeStyle = '#C9A23A';
    g.lineWidth = 1.6 * r;
    g.strokeRect(x - 5 * r, y + 2 * r, 10 * r, 7 * r);
    g.beginPath();
    g.arc(x, y + 2 * r, 3 * r, Math.PI, 0);
    g.stroke();
  }
  // Nom.
  g.font = `700 ${13 * r}px ${FONT}`;
  const lw = tw + 10 * r;
  g.fillStyle = 'rgba(10,15,15,0.85)';
  g.fillRect(cx - lw / 2, base + 4 * r, lw, 17 * r);
  g.fillStyle = color;
  g.fillRect(cx - lw / 2, base + 4 * r, 3 * r, 17 * r);
  g.fillStyle = '#F2F2F2';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(name, cx + 1 * r, base + 12.5 * r);
  return { data: g.getImageData(0, 0, w, h), height: h };
}

/**
 * Drapeaux du mode « capture » (D71) : fanion de l'équipe qui le tient,
 * flèches des conditions (de la couleur du drapeau requis), anneau doré sur
 * ceux que l'équipe peut prendre. `lockedIds` : verrous de perk en cours.
 */
export function useFlagsLayer(
  map: maplibregl.Map | null,
  flags: readonly Flag[],
  viewer: FlagViewer,
  lockedIds: ReadonlySet<string>,
  onSelect?: (id: string) => void,
) {
  const state = useRef({ flags, viewer, lockedIds, onSelect });
  state.current = { flags, viewer, lockedIds, onSelect };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { flags: list, viewer: v, lockedIds: locks } = state.current;
      const points = list.map((f) => {
        const color = flagColor(f.ownerTeamId, v);
        const locked = f.orgaLocked || locks.has(f.id);
        const key = `flag|${f.name}|${color}|${locked ? 1 : 0}|${ratio}`;
        if (!map.hasImage(key)) map.addImage(key, flagImage(f.name, color, locked, ratio).data, { pixelRatio: ratio });
        return {
          type: 'Feature' as const,
          properties: { id: f.id, icon: key, capturable: !locked && capturableBy(f, v.teamId, list) },
          geometry: { type: 'Point' as const, coordinates: f.position },
        };
      });
      const arrows = flagArrows(list, v).flatMap((a) => [
        { type: 'Feature' as const, properties: { color: a.color, open: a.open }, geometry: { type: 'LineString' as const, coordinates: a.line } },
        { type: 'Feature' as const, properties: { color: a.color, open: a.open }, geometry: { type: 'Polygon' as const, coordinates: [a.head] } },
      ]);
      const pointData = { type: 'FeatureCollection', features: points } as maplibregl.GeoJSONSourceSpecification['data'];
      const arrowData = { type: 'FeatureCollection', features: arrows } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(POINTS) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(pointData);
        (map.getSource(ARROWS) as maplibregl.GeoJSONSource | undefined)?.setData(arrowData);
        return;
      }
      map.addSource(ARROWS, { type: 'geojson', data: arrowData });
      map.addSource(POINTS, { type: 'geojson', data: pointData });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      // Liseré sombre sous les flèches : lisibles même grises sur un fond clair.
      map.addLayer(
        {
          id: LAYERS.arrowCasing,
          type: 'line',
          source: ARROWS,
          filter: ['==', ['geometry-type'], 'LineString'],
          layout: { 'line-cap': 'round' },
          paint: { 'line-color': '#0A0F0F', 'line-width': ['case', ['get', 'open'], 7, 5], 'line-opacity': 0.55 },
        },
        before,
      );
      map.addLayer(
        { id: LAYERS.headCasing, type: 'line', source: ARROWS, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'line-color': '#0A0F0F', 'line-width': 2.5, 'line-opacity': 0.7 } },
        before,
      );
      map.addLayer(
        {
          id: LAYERS.arrowLine,
          type: 'line',
          source: ARROWS,
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['!', ['get', 'open']]],
          paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-dasharray': [2, 1.5], 'line-opacity': 0.85 },
        },
        before,
      );
      map.addLayer(
        {
          id: LAYERS.arrowOpen,
          type: 'line',
          source: ARROWS,
          filter: ['all', ['==', ['geometry-type'], 'LineString'], ['get', 'open']],
          paint: { 'line-color': ['get', 'color'], 'line-width': 4 },
        },
        before,
      );
      map.addLayer(
        { id: LAYERS.arrowHead, type: 'fill', source: ARROWS, filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.95 } },
        before,
      );
      map.addLayer(
        {
          id: LAYERS.ring,
          type: 'circle',
          source: POINTS,
          filter: ['==', ['get', 'capturable'], true],
          paint: { 'circle-radius': 22, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#C9A23A', 'circle-stroke-width': 2.5, 'circle-translate': [0, -16] },
        },
        before,
      );
      map.addLayer(
        {
          id: LAYERS.icon,
          type: 'symbol',
          source: POINTS,
          // Le pied du mât sur le point du drapeau.
          layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-offset': [0, 22], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        },
        before,
      );
    };

    const click = (e: maplibregl.MapMouseEvent) => {
      if (!map.getLayer(LAYERS.icon) || !state.current.onSelect) return;
      const hit = map.queryRenderedFeatures(e.point, { layers: [LAYERS.icon, LAYERS.ring] })[0];
      const id = hit?.properties?.id as string | undefined;
      if (id) state.current.onSelect(id);
    };
    map.on('style.load', redraw);
    map.on('click', click);
    redrawRef.current = redraw;
    redraw();
    return () => {
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      map.off('click', click);
      if (!map.getStyle()) return;
      for (const id of Object.values(LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
      for (const s of [POINTS, ARROWS]) if (map.getSource(s)) map.removeSource(s);
    };
  }, [map]);

  const lockKey = [...lockedIds].sort().join();
  useEffect(() => {
    redrawRef.current();
  }, [map, flags, viewer.teamId, viewer.colors, lockKey]);
}
