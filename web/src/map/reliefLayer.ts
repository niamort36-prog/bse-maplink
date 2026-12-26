import type * as maplibregl from 'maplibre-gl';
import { create } from 'zustand';
import { lonLatToWorld } from '@bse/shared';
import { RELIEF_LAYER, reliefColor, TERRAIN_LAYER, type ReliefRange } from './basemaps';
import { loadHeights } from './elevation';

/*
 * Relief en couleur (D167) : la palette s'étale entre le point bas et le point haut de la zone affichée. Sur une échelle
 * fixe, un terrain de jeu de 30 m de dénivelé serait d'une seule couleur.
 */

/** Altitudes aux deux bouts de la palette ; la légende du menu de carte les affiche. */
export const useReliefRange = create<{ range: ReliefRange | null }>(() => ({ range: null }));

/** Écart le plus petit : en dessous, on colorerait le bruit du modèle de terrain. */
const MIN_SPAN = 20;

/** Bornes de la palette, arrondies à 5 m, sans les 2 % extrêmes (un trou, une tour). Pur. */
export function rangeOf(heights: number[]): ReliefRange | null {
  if (!heights.length) return null;
  const sorted = Float32Array.from(heights).sort();
  const at = (q: number) => sorted[Math.round((sorted.length - 1) * q)]!;
  const [low, high] = [at(0.02), at(0.98)];
  const spare = Math.max(0, MIN_SPAN - (high - low)) / 2;
  return [Math.floor((low - spare) / 5) * 5, Math.ceil((high + spare) / 5) * 5];
}

const cache = new Map<string, Promise<Float32Array | null>>();
function heightsAt(z: number, x: number, y: number) {
  const key = `${z}/${x}/${y}`;
  let tile = cache.get(key);
  if (!tile) {
    tile = loadHeights(z, x, y).then((h) => {
      if (!h) cache.delete(key); // hors ligne : nouvel essai au prochain déplacement
      return h;
    });
    cache.set(key, tile);
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
  }
  return tile;
}

async function viewRange(map: maplibregl.Map): Promise<ReliefRange | null> {
  const b = map.getBounds();
  let z = Math.max(0, Math.min(TERRAIN_LAYER.maxzoom, Math.floor(map.getZoom())));
  const box = () => [...lonLatToWorld(b.getWest(), b.getNorth(), z), ...lonLatToWorld(b.getEast(), b.getSouth(), z)] as const;
  let [x0, y0, x1, y1] = box();
  // Carte inclinée : l'horizon est loin, on regarde de moins près.
  while (z > 0 && (Math.floor(x1 / 256) - Math.floor(x0 / 256) + 1) * (Math.floor(y1 / 256) - Math.floor(y0 / 256) + 1) > 16) {
    z--;
    [x0, y0, x1, y1] = box();
  }
  const jobs: Promise<number[]>[] = [];
  for (let tx = Math.floor(x0 / 256); tx <= Math.floor(x1 / 256); tx++) {
    for (let ty = Math.floor(y0 / 256); ty <= Math.floor(y1 / 256); ty++) {
      jobs.push(
        heightsAt(z, tx, ty).then((h) => {
          const out: number[] = [];
          for (let y = 0; h && y < 256; y += 4) for (let x = 0; x < 256; x += 4) {
            const [wx, wy] = [tx * 256 + x, ty * 256 + y];
            if (wx >= x0 && wx <= x1 && wy >= y0 && wy <= y1) out.push(Math.max(-10, h[y * 256 + x]!)); // le fond de la mer écraserait les couleurs de la côte
          }
          return out;
        }),
      );
    }
  }
  return rangeOf((await Promise.all(jobs)).flat());
}

/** Suit la zone affichée ; renvoie la fonction d'arrêt. */
export function followRelief(map: maplibregl.Map): () => void {
  let turn = 0;
  const paint = () => {
    const { range } = useReliefRange.getState();
    if (range && map.getLayer(RELIEF_LAYER)) map.setPaintProperty(RELIEF_LAYER, 'color-relief-color', reliefColor(range));
  };
  const update = async () => {
    const mine = ++turn;
    const range = await viewRange(map);
    const was = useReliefRange.getState().range;
    if (mine !== turn || !range || (was && was[0] === range[0] && was[1] === range[1])) return;
    useReliefRange.setState({ range });
    paint();
  };
  const move = () => void update();
  map.on('moveend', move);
  map.on('style.load', paint);
  move();
  return () => {
    turn = -1;
    map.off('moveend', move);
    map.off('style.load', paint);
  };
}
