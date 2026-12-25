import { lonLatToWorld } from '@bse/shared';
import { destination, type LonLat } from '@web/objects/geometry';
import { ZOOM, type Bbox, type Building, type TerrainData } from '../terrain/source';
import { CENTER, square } from './helpers';

/* Un terrain inventé, dessiné à la main : la CI n'appelle ni l'IGN, ni les tuiles de relief. */

export const go = (bearing: number, m: number) => destination(CENTER, bearing, m);
export const box = (c: LonLat, half: number): LonLat[] => square(c, half);
export const house = (id: string, c: LonLat, half = 5, extra: Partial<Building> = {}): Building => ({ id, ring: box(c, half), height: 6, nature: 'Indifférenciée', uses: ['Résidentiel'], ...extra });
/** Maisons alignées en grille autour d'un point. */
export const block = (prefix: string, c: LonLat, side: number, gap: number, half = 5) =>
  Array.from({ length: side * side }, (_, i) => house(`${prefix}${i}`, destination(destination(c, 90, ((i % side) - side / 2) * gap), 0, (Math.floor(i / side) - side / 2) * gap), half));

export const FARM = go(90, 300);
export const WOOD = go(0, 300);
export const POND = go(180, 300);
export function data(extra: Partial<TerrainData> = {}, half = 1600, height: (east: number, north: number) => number = () => 300): TerrainData {
  const bbox: Bbox = [go(270, half)[0], go(180, half)[1], go(90, half)[0], go(0, half)[1]];
  const [x0, y0] = lonLatToWorld(bbox[0], bbox[3], ZOOM).map(Math.floor) as [number, number];
  const [x1, y1] = lonLatToWorld(bbox[2], bbox[1], ZOOM).map(Math.ceil) as [number, number];
  const [width, h] = [x1 - x0, y1 - y0];
  const cell = (2 * half) / width;
  const dm = Int16Array.from({ length: width * h }, (_, i) => height(((i % width) - width / 2) * cell, (h / 2 - Math.floor(i / width)) * cell) * 10);
  return {
    version: 1, bbox, fetchedAt: '2026-12-25T10:00:00.000Z', reliefOnly: false,
    buildings: [house('maison', FARM), house('hangar', destination(FARM, 90, 25), 9, { nature: 'Industriel, agricole ou commercial', uses: ['Indifférencié'] })],
    vegetation: [{ kind: 'Forêt fermée de feuillus', rings: [box(WOOD, 120)] }],
    water: [{ kind: 'Retenue', rings: [box(POND, 60)] }],
    hedges: [], streams: [], roads: [{ kind: 'Route à 1 chaussée', line: [go(270, 1500), go(90, 1500)], width: 5 }],
    names: [{ kind: 'Lieu-dit habité', name: 'les Vergnes', at: FARM }],
    heights: { x0, y0, width, height: h, dm },
    ...extra,
  };
}
