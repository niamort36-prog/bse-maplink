import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { Flag, Zone } from '@bse/shared';
import { flagArrows, flagColor, flagFront, flagZoneFront, capturableBy, type FlagViewer } from '../flags/model';
import { captureRatio, type LiveCapture } from '../flags/useFlags';
import { circlePolygon } from '../objects/geometry';
import { whenStyleReady } from './whenReady';
import { underZones } from './zonesLayer';
import { visibleInterval } from './power';

const POINTS = 'flags';
const ARROWS = 'flag-arrows';
const FRONT = 'flag-front';
const ZONES = 'flag-zones';
/** Pas de la barre de chargement (40 crans) : autant d'images par drapeau au plus. */
const STEPS = 40;
const LAYERS = { frontArea: 'flag-front-area', frontCasing: 'flag-front-casing', front: 'flag-front', frontDash: 'flag-front-dash', zoneFill: 'flag-zones-fill', zoneLine: 'flag-zones-line', arrowCasing: 'flag-arrows-casing', headCasing: 'flag-arrows-head-casing', arrowLine: 'flag-arrows-line', arrowOpen: 'flag-arrows-open', arrowHead: 'flag-arrows-head', arrowLabel: 'flag-arrows-label', ring: 'flags-ring', icon: 'flags-icon' };
const FONT = '"Rajdhani", "Sofia Sans Condensed", sans-serif';
/** Au-dessus des objets et des zones, sous les joueurs. */
const BELOW = 'live-members-symbols';

/**
 * Image d'un drapeau : mât, fanion à la couleur de l'équipe (gris neutre),
 * cadenas s'il est verrouillé, nom dessous. Les fonds n'ont pas de glyphes :
 * le texte est dessiné ici avec les polices embarquées.
 */
function flagImage(
  name: string,
  color: string,
  locked: boolean,
  r: number,
  bar: { ratio: number; color: string; paused: boolean } | null,
): { data: ImageData; height: number } {
  const ctx0 = document.createElement('canvas').getContext('2d')!;
  ctx0.font = `700 ${13 * r}px ${FONT}`;
  const tw = ctx0.measureText(name).width;
  const w = Math.ceil(Math.max(40 * r, tw + 12 * r));
  // Place réservée sous le nom pour la barre de capture : le pied du mât reste au même endroit.
  const h = Math.ceil(66 * r);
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
  if (bar) {
    // Barre de chargement de la capture (D72) ; dorée quand elle est en pause.
    const bw = Math.max(lw, 34 * r);
    const y = base + 23 * r;
    g.fillStyle = 'rgba(10,15,15,0.9)';
    g.fillRect(cx - bw / 2, y, bw, 6 * r);
    g.fillStyle = bar.paused ? '#C9A23A' : bar.color;
    g.fillRect(cx - bw / 2 + r, y + r, (bw - 2 * r) * bar.ratio, 4 * r);
  }
  return { data: g.getImageData(0, 0, w, h), height: h };
}

/** Drapeau sous un point de l'écran (pour l'ouvrir au lieu de la roue), ou null. */
export function flagAt(map: maplibregl.Map, point: { x: number; y: number }): string | null {
  const layers = [LAYERS.icon, LAYERS.ring].filter((id) => map.getLayer(id));
  if (!layers.length) return null;
  const hit = map.queryRenderedFeatures([point.x, point.y], { layers })[0];
  return (hit?.properties?.id as string | undefined) ?? null;
}

/** Étiquette d'une flèche de condition : nom de l'équipe dont c'est le chemin, liseré à sa couleur. */
function arrowLabelImage(text: string, color: string, r: number): ImageData {
  const ctx0 = document.createElement('canvas').getContext('2d')!;
  ctx0.font = `700 ${11 * r}px ${FONT}`;
  const w = Math.ceil(ctx0.measureText(text).width + 12 * r);
  const h = Math.ceil(16 * r);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(10,15,15,0.88)';
  g.fillRect(0, 0, w, h);
  g.strokeStyle = color;
  g.lineWidth = 1.5 * r;
  g.strokeRect(0.75 * r, 0.75 * r, w - 1.5 * r, h - 1.5 * r);
  g.font = `700 ${11 * r}px ${FONT}`;
  g.fillStyle = '#F2F2F2';
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(text, w / 2, h / 2 + 0.5 * r);
  return g.getImageData(0, 0, w, h);
}

/**
 * Drapeaux du mode « capture » (D71) : fanion de l'équipe qui le tient,
 * flèches des conditions (à la couleur de l'équipe dont c'est le chemin, son nom au milieu), anneau doré sur
 * ceux que l'équipe peut prendre. `lockedIds` : verrous de perk en cours.
 */
export function useFlagsLayer(
  map: maplibregl.Map | null,
  flags: readonly Flag[],
  viewer: FlagViewer,
  lockedIds: ReadonlySet<string>,
  onSelect?: (id: string) => void,
  /** Délai de capture (D72) : captures en cours (barre de chargement) et diamètre de la zone (cercle autour de chaque drapeau). */
  capture?: { captures: readonly LiveCapture[]; zoneDiameter: number | null; front?: boolean; /** Front rattaché à une zone (D143). */ frontZone?: Pick<Zone, 'geometry' | 'style'> | null; frontFill?: number },
) {
  const state = useRef({ flags, viewer, lockedIds, onSelect, capture });
  state.current = { flags, viewer, lockedIds, onSelect, capture };
  const redrawRef = useRef<() => void>(() => {});
  const frontCache = useRef<{ key: string; features: unknown[] }>({ key: '', features: [] });

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const { flags: list, viewer: v, lockedIds: locks, capture } = state.current;
      const now = Date.now();
      const running = new Map((capture?.captures ?? []).map((c) => [c.flagId, c]));
      const points = list.map((f) => {
        const color = flagColor(f.ownerTeamId, v);
        const locked = f.orgaLocked || locks.has(f.id);
        const c = running.get(f.id);
        const bar = c ? { ratio: Math.floor(captureRatio(c, now) * STEPS) / STEPS, color: flagColor(c.teamId, v), paused: c.paused !== null } : null;
        const key = `flag|${f.name}|${color}|${locked ? 1 : 0}|${ratio}|${bar ? `${bar.ratio}|${bar.color}|${bar.paused ? 1 : 0}` : '-'}`;
        if (!map.hasImage(key)) map.addImage(key, flagImage(f.name, color, locked, ratio, bar).data, { pixelRatio: ratio });
        return {
          type: 'Feature' as const,
          properties: { id: f.id, icon: key, capturable: !locked && capturableBy(f, v.teamId, list) },
          geometry: { type: 'Point' as const, coordinates: f.position },
        };
      });
      const arrows = flagArrows(list, v).flatMap((a) => {
        const out: Array<{ type: 'Feature'; properties: Record<string, unknown>; geometry: { type: 'LineString' | 'Polygon' | 'Point'; coordinates: unknown } }> = [
          { type: 'Feature' as const, properties: { color: a.color, open: a.open }, geometry: { type: 'LineString' as const, coordinates: a.line } },
          { type: 'Feature' as const, properties: { color: a.color, open: a.open }, geometry: { type: 'Polygon' as const, coordinates: [a.head] } },
        ];
        if (a.label) {
          const key = `flag-arrow|${a.label}|${a.color}`;
          if (!map.hasImage(key)) map.addImage(key, arrowLabelImage(a.label, a.color, ratio), { pixelRatio: ratio });
          out.push({ type: 'Feature' as const, properties: { label: key }, geometry: { type: 'Point' as const, coordinates: a.mid } });
        }
        return out;
      });
      const radius = capture?.zoneDiameter ? capture.zoneDiameter / 2 : 0;
      const zones = radius
        ? list.map((f) => {
            const c = running.get(f.id);
            return {
              type: 'Feature' as const,
              properties: { color: c ? flagColor(c.teamId, v) : flagColor(f.ownerTeamId, v), active: Boolean(c) },
              geometry: { type: 'Polygon' as const, coordinates: [circlePolygon(f.position, radius, 48)] },
            };
          })
        : [];
      // Ligne de front (D91) : recalculée seulement quand un drapeau change de main ou de place.
      const frontKey = capture?.front ? JSON.stringify([list.map((f) => [f.id, f.ownerTeamId, f.position]), v.teamId, [...(v.colors ?? [])], capture.frontZone?.geometry, capture.frontZone?.style.radius, capture.frontFill]) : '';
      if (frontKey !== frontCache.current.key) {
        const glued = capture?.front && capture.frontZone ? flagZoneFront(list, v, capture.frontZone) : null;
        frontCache.current = {
          key: frontKey,
          features: [
            ...(glued?.areas ?? []).map((a) => ({ type: 'Feature' as const, properties: { color: a.color, opacity: capture?.frontFill ?? 0 }, geometry: { type: 'MultiPolygon' as const, coordinates: a.area } })),
            ...(glued?.lines ?? (capture?.front ? flagFront(list, v) : [])).map((f) => ({ type: 'Feature' as const, properties: { color: f.color, dash: f.dash }, geometry: { type: 'LineString' as const, coordinates: f.line } })),
          ],
        };
      }
      const frontData = { type: 'FeatureCollection', features: frontCache.current.features } as maplibregl.GeoJSONSourceSpecification['data'];
      const zoneData = { type: 'FeatureCollection', features: zones } as maplibregl.GeoJSONSourceSpecification['data'];
      const pointData = { type: 'FeatureCollection', features: points } as maplibregl.GeoJSONSourceSpecification['data'];
      const arrowData = { type: 'FeatureCollection', features: arrows } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(POINTS) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(pointData);
        (map.getSource(ARROWS) as maplibregl.GeoJSONSource | undefined)?.setData(arrowData);
        (map.getSource(ZONES) as maplibregl.GeoJSONSource | undefined)?.setData(zoneData);
        (map.getSource(FRONT) as maplibregl.GeoJSONSource | undefined)?.setData(frontData);
        return;
      }
      map.addSource(FRONT, { type: 'geojson', data: frontData });
      map.addSource(ZONES, { type: 'geojson', data: zoneData });
      map.addSource(ARROWS, { type: 'geojson', data: arrowData });
      map.addSource(POINTS, { type: 'geojson', data: pointData });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      // Ligne de front : liseré sombre, trait d'un camp, tirets de l'autre (comme la Ruée).
      const lineLayout = { 'line-cap': 'round', 'line-join': 'round' } as const;
      const isLine = ['==', ['geometry-type'], 'LineString'] as maplibregl.FilterSpecification;
      map.addLayer({ id: LAYERS.frontArea, type: 'fill', source: FRONT, filter: ['!=', ['geometry-type'], 'LineString'] as maplibregl.FilterSpecification, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'opacity'], 'fill-antialias': false } }, underZones(map));
      map.addLayer({ id: LAYERS.frontCasing, type: 'line', source: FRONT, filter: isLine, layout: lineLayout, paint: { 'line-color': '#0A0F0F', 'line-width': 9, 'line-opacity': 0.55, 'line-blur': 2 } }, before);
      map.addLayer({ id: LAYERS.front, type: 'line', source: FRONT, filter: isLine, layout: lineLayout, paint: { 'line-color': ['get', 'color'], 'line-width': 4.5 } }, before);
      map.addLayer({ id: LAYERS.frontDash, type: 'line', source: FRONT, filter: isLine, layout: { 'line-join': 'round' }, paint: { 'line-color': ['get', 'dash'], 'line-width': 4.5, 'line-dasharray': [1, 2] } }, before);
      // Zone de capture : discrète au repos, marquée pendant une capture.
      map.addLayer(
        { id: LAYERS.zoneFill, type: 'fill', source: ZONES, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'active'], 0.22, 0.06] } },
        before,
      );
      map.addLayer(
        {
          id: LAYERS.zoneLine,
          type: 'line',
          source: ZONES,
          paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'active'], 2.5, 1.2], 'line-dasharray': [3, 2], 'line-opacity': 0.8 },
        },
        before,
      );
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
      // Nom de l'équipe au milieu de la flèche : à qui s'applique cet ordre de capture.
      map.addLayer(
        {
          id: LAYERS.arrowLabel,
          type: 'symbol',
          source: ARROWS,
          filter: ['==', ['geometry-type'], 'Point'],
          layout: { 'icon-image': ['get', 'label'], 'icon-allow-overlap': false, 'icon-padding': 2 },
        },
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
          layout: { 'icon-image': ['get', 'icon'], 'icon-anchor': 'bottom', 'icon-offset': [0, 30], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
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
      for (const s of [POINTS, ARROWS, ZONES, FRONT]) if (map.getSource(s)) map.removeSource(s);
    };
  }, [map]);

  const lockKey = [...lockedIds].sort().join();
  const captureKey = (capture?.captures ?? []).map((c) => `${c.flagId}:${c.paused}:${c.localAt}`).join();
  useEffect(() => {
    redrawRef.current();
  }, [map, flags, viewer.teamId, viewer.colors, viewer.names, lockKey, captureKey, capture?.zoneDiameter, capture?.front, capture?.frontZone, capture?.frontFill]);
  // La barre avance seule entre deux messages du serveur.
  const running = (capture?.captures ?? []).some((c) => c.paused === null);
  useEffect(() => {
    if (!running) return;
    return visibleInterval(() => redrawRef.current(), 500);
  }, [running]);
}
