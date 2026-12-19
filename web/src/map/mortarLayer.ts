import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import type { MortarState } from '@bse/shared';
import { circlePolygon, type LonLat } from '../objects/geometry';
import { iconUrl } from '../icons/catalog';
import { whenStyleReady } from './whenReady';
import { visibleInterval } from './power';

const SOURCE = 'mortars';
const ICONS = 'mortars-points';
/** Le calque d'icônes est surélevé en 3D (map/raisedIcons.ts). */
export const MORTAR_ICON_LAYER = 'mortars-icon';
const LAYERS = { impactFill: 'mortars-impact-fill', impactLine: 'mortars-impact-line', path: 'mortars-path', shell: 'mortars-shell', icon: MORTAR_ICON_LAYER };
const BELOW = 'live-members-symbols';
/** Fichiers du catalogue du propriétaire : mortier ami, ou adverse (console, replay en vraies couleurs). */
const IMAGES = { friend: 'mortar.png', hostile: 'mortar hostile.png' } as const;
const SHOW_MS = 10 * 60_000;
const IMPACT = '#E02424';

/**
 * BravoSierraMortar sur la carte (D79) : mortier (icône du catalogue), tir en vol
 * (trajectoire en pointillé, obus qui avance, zone visée), impact (zone rouge qui
 * s'efface en dix minutes). Trajectoires et zones restent au sol.
 */
export function useMortarLayer(map: maplibregl.Map | null, state: MortarState, viewerTeamId: string | null) {
  const data = useRef({ state, viewerTeamId });
  data.current = { state, viewerTeamId };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const loadImages = () => {
      for (const [name, file] of Object.entries(IMAGES)) {
        const id = `mortar-${name}`;
        if (map.hasImage(id)) continue;
        const img = new Image(64, 64);
        img.onload = () => {
          if (!map.getStyle() || map.hasImage(id)) return;
          map.addImage(id, img, { pixelRatio: 2 });
          redrawRef.current();
        };
        img.src = iconUrl(file);
      }
    };
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      loadImages();
      const { state: s, viewerTeamId: me } = data.current;
      const now = Date.now();
      const features: Array<Record<string, unknown>> = [];
      for (const sh of s.shots) {
        const impact = Date.parse(sh.impactAt);
        const age = now - impact;
        if (age > SHOW_MS) continue;
        const flying = age < 0;
        const ring = circlePolygon(sh.end as LonLat, sh.radius, 48);
        if (flying) {
          features.push({ type: 'Feature', properties: { kind: 'target' }, geometry: { type: 'Polygon', coordinates: [ring] } });
          if (sh.start) {
            features.push({ type: 'Feature', properties: { kind: 'path', opacity: 0.9 }, geometry: { type: 'LineString', coordinates: [sh.start, sh.end] } });
            // Obus : avance en ligne droite sur la trajectoire au fil du temps de vol.
            const fired = sh.firedAt ? Date.parse(sh.firedAt) : impact;
            const k = impact > fired ? Math.min(1, Math.max(0, (now - fired) / (impact - fired))) : 1;
            const at: LonLat = [sh.start[0] + (sh.end[0] - sh.start[0]) * k, sh.start[1] + (sh.end[1] - sh.start[1]) * k];
            features.push({ type: 'Feature', properties: { kind: 'shell' }, geometry: { type: 'Point', coordinates: at } });
          }
        } else {
          const fade = 1 - age / SHOW_MS;
          features.push({ type: 'Feature', properties: { kind: 'impact', opacity: 0.35 * fade, line: 0.9 * fade }, geometry: { type: 'Polygon', coordinates: [ring] } });
          if (sh.start) features.push({ type: 'Feature', properties: { kind: 'path', opacity: 0.35 * fade }, geometry: { type: 'LineString', coordinates: [sh.start, sh.end] } });
        }
      }
      const icons = s.mortars.map((m) => ({
        type: 'Feature' as const,
        properties: { image: me === null || m.teamId === me ? 'mortar-friend' : 'mortar-hostile' },
        geometry: { type: 'Point' as const, coordinates: m.position },
      }));
      const fc = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const pts = { type: 'FeatureCollection', features: icons } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(fc);
        (map.getSource(ICONS) as maplibregl.GeoJSONSource | undefined)?.setData(pts);
        return;
      }
      map.addSource(SOURCE, { type: 'geojson', data: fc });
      map.addSource(ICONS, { type: 'geojson', data: pts });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      map.addLayer({ id: LAYERS.impactFill, type: 'fill', source: SOURCE, filter: ['==', ['get', 'kind'], 'impact'], paint: { 'fill-color': IMPACT, 'fill-opacity': ['get', 'opacity'] } }, before);
      map.addLayer(
        {
          id: LAYERS.impactLine,
          type: 'line',
          source: SOURCE,
          filter: ['any', ['==', ['get', 'kind'], 'impact'], ['==', ['get', 'kind'], 'target']],
          paint: {
            'line-color': IMPACT,
            'line-width': ['case', ['==', ['get', 'kind'], 'target'], 2, 2.5],
            'line-dasharray': [2, 2],
            'line-opacity': ['case', ['==', ['get', 'kind'], 'target'], 0.9, ['get', 'line']],
          },
        },
        before,
      );
      map.addLayer(
        { id: LAYERS.path, type: 'line', source: SOURCE, filter: ['==', ['get', 'kind'], 'path'], layout: { 'line-cap': 'round' }, paint: { 'line-color': '#FF8C1A', 'line-width': 2.5, 'line-dasharray': [3, 2], 'line-opacity': ['get', 'opacity'] } },
        before,
      );
      map.addLayer(
        { id: LAYERS.shell, type: 'circle', source: SOURCE, filter: ['==', ['get', 'kind'], 'shell'], paint: { 'circle-radius': 5, 'circle-color': '#FF8C1A', 'circle-stroke-color': '#0A0F0F', 'circle-stroke-width': 2 } },
        before,
      );
      map.addLayer(
        { id: LAYERS.icon, type: 'symbol', source: ICONS, layout: { 'icon-image': ['get', 'image'], 'icon-allow-overlap': true, 'icon-ignore-placement': true } },
        before,
      );
    };
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    // L'obus avance et les zones d'impact s'effacent : on redessine chaque seconde (page visible ;
    // des données identiques ne redessinent rien, voir installSetDataGuard).
    const stopTimer = visibleInterval(redraw, 1000);
    return () => {
      stopTimer();
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      if (!map.getStyle()) return;
      for (const id of Object.values(LAYERS)) if (map.getLayer(id)) map.removeLayer(id);
      for (const s of [SOURCE, ICONS]) if (map.getSource(s)) map.removeSource(s);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, state, viewerTeamId]);
}
