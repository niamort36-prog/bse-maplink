import { useEffect, useRef } from 'react';
import * as maplibregl from 'maplibre-gl';
import { perkParams, perkPhase, type PerkActivation } from '@bse/shared';
import { circlePolygon, destination } from '../objects/geometry';
import { iconEntry, iconFile } from '../objects/render';
import { iconUrl } from '../icons';
import { whenStyleReady } from './whenReady';
import { visibleInterval } from './power';

const SOURCE = 'perks';
const LAYERS = { fill: 'perks-fill', line: 'perks-line' };
const BELOW = ['map-objects-fill', 'live-members-symbols'];
/** Un tour d'orbite du drone, en millisecondes. */
const ORBIT_MS = 20_000;

/** Couleur d'un perk : le nôtre en bleu ami, un perk adverse en rouge (§4.3) ; l'orga voit les couleurs d'équipe. */
export function perkColor(a: PerkActivation, viewerTeamId: string | null, teamColors?: Map<string, string>): string {
  if (teamColors) return teamColors.get(a.teamId) ?? '#FFD24D';
  return a.teamId === viewerTeamId ? '#4DA3FF' : '#FF4D4D';
}

/**
 * Perks sur la carte (§5) : cercle du drone (pointillé, grisé s'il est
 * brouillé) et icône UAV en orbite ; zone teintée du brouilleur.
 */
export function usePerksLayer(
  map: maplibregl.Map | null,
  activations: readonly PerkActivation[],
  viewerTeamId: string | null,
  teamColors?: Map<string, string>,
  /** Horloge du replay (§3.8) ; par défaut l'heure de l'appareil. */
  clock?: () => number,
) {
  const state = useRef({ activations, viewerTeamId, teamColors, clock });
  state.current = { activations, viewerTeamId, teamColors, clock };
  const redrawRef = useRef<() => void>(() => {});
  const drones = useRef(new Map<string, maplibregl.Marker>());

  useEffect(() => {
    if (!map) return;
    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      const now = state.current.clock?.() ?? Date.now();
      const { activations: list, viewerTeamId: team, teamColors: colors } = state.current;
      // Satellite : toute la carte ; verrou de drapeau : le cadenas est sur le drapeau (D71).
      const features = list.filter((a) => a.perkId !== 'satellite' && a.perkId !== 'flagLock').map((a) => {
        const phase = perkPhase(a, now);
        return {
          type: 'Feature' as const,
          properties: {
            color: phase === 'neutralized' ? '#8A8F8F' : perkColor(a, team, colors),
            jammer: a.perkId === 'jammer',
            opacity: a.perkId === 'jammer' ? 0.22 : phase === 'inbound' ? 0.04 : 0.1,
          },
          geometry: { type: 'Polygon' as const, coordinates: [circlePolygon(a.center, a.radius)] },
        };
      });
      const data = { type: 'FeatureCollection' as const, features };
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
      else {
        const before = BELOW.find((l) => map.getLayer(l));
        map.addSource(SOURCE, { type: 'geojson', data });
        map.addLayer({ id: LAYERS.fill, type: 'fill', source: SOURCE, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'opacity'] } }, before);
        map.addLayer({ id: LAYERS.line, type: 'line', source: SOURCE, paint: { 'line-color': ['get', 'color'], 'line-width': 2, 'line-dasharray': [2, 2] } }, before);
      }

      // Icône du drone en orbite : seulement s'il est arrivé, pas brouillé, et si l'orga l'a rendu visible.
      const keep = new Set<string>();
      for (const a of list) {
        if (a.perkId !== 'drone' || perkPhase(a, now) !== 'active') continue;
        if (perkParams('drone', a.params).iconVisibility.mode === 'none') continue;
        keep.add(a.id);
        if (drones.current.has(a.id)) continue;
        const entry = iconEntry('uav');
        const file = entry ? iconFile(entry, a.teamId === team || colors ? 'friend' : 'hostile') : undefined;
        const el = document.createElement('div');
        el.className = 'perk-drone';
        if (file) el.style.backgroundImage = `url("${iconUrl(file)}")`;
        drones.current.set(a.id, new maplibregl.Marker({ element: el }).setLngLat(a.center).addTo(map));
      }
      for (const [id, marker] of drones.current) {
        if (!keep.has(id)) {
          marker.remove();
          drones.current.delete(id);
        }
      }
    };

    // Orbite : la position de l'icône avance doucement sur le cercle.
    const stopOrbit = visibleInterval(() => {
      if (!drones.current.size) return;
      const t = ((state.current.clock?.() ?? Date.now()) % ORBIT_MS) / ORBIT_MS;
      for (const [id, marker] of drones.current) {
        const a = state.current.activations.find((x) => x.id === id);
        if (a) marker.setLngLat(destination(a.center, t * 360, a.radius * 0.85));
      }
    }, 150);
    map.on('style.load', redraw);
    redrawRef.current = redraw;
    redraw();
    // Les phases changent avec le temps (arrivée, fin) même sans nouvel événement.
    const stopTick = visibleInterval(redraw, 1000);
    const markers = drones.current;
    return () => {
      redrawRef.current = () => {};
      stopOrbit();
      stopTick();
      map.off('style.load', redraw);
      markers.forEach((m) => m.remove());
      markers.clear();
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, activations, viewerTeamId, teamColors]);
}
