import { gridCellAt, gridLayout, type Zone } from '@bse/shared';
import { isColorable, type IconEntry } from '../icons/catalog';
import { cardinal, distance, toMils, type AngleUnit, type DistanceUnit, type LonLat } from '../objects/geometry';

/** Ce que disent les annonces vocales (D170) : lieu d'un point, distances à lire à voix haute, marqueurs proches. Pur, testé. */
export type T = (key: string, o?: Record<string, unknown>) => string;

/** Distances proposées pour l'alerte de proximité, en mètres. */
export const NEAR_RANGES = [50, 100, 200, 300, 500, 1000] as const;

/** Un message ou un marqueur plus vieux (retour de coupure) n'est plus annoncé. */
const FRESH_MS = 60_000;

/** Éléments jamais vus et tout juste créés ; `since` : arrivée sur l'écran, en heure du serveur. */
export function takeFresh<I extends { id: string; createdAt: string }>(items: readonly I[], seen: Set<string>, since: number, now: number): I[] {
  return items.filter((i) => {
    if (seen.has(i.id)) return false;
    seen.add(i.id);
    return Date.parse(i.createdAt) > Math.max(since, now - FRESH_MS);
  });
}

function insideRing(ring: readonly LonLat[], [x, y]: LonLat): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Zones nommées et case de quadrillage qui contiennent le point. La zone de jeu, où tout se passe, n'apprend rien. */
export function placeOf(zones: readonly Zone[], at: LonLat): { zones: string[]; cell: string | null } {
  const names: string[] = [];
  let cell: string | null = null;
  for (const z of zones) {
    const g = z.geometry;
    if (z.type === 'grid') {
      if (g.type === 'Polygon' && z.style.gridSize) cell ??= gridCellAt(gridLayout(g.coordinates[0]!, z.style.gridSize), at[0], at[1]);
      continue;
    }
    if (z.type === 'playArea' || z.style.hideName || !z.name) continue;
    const inside = g.type === 'Polygon' ? insideRing(g.coordinates[0]!, at) : g.type === 'Point' && distance(g.coordinates, at) <= (z.style.radius ?? 0);
    if (inside) names.push(z.name);
  }
  return { zones: names, cell };
}

/** Distance dite en toutes lettres, à la dizaine : « 120 mètres », « 1,4 kilomètre ». */
export function spokenDistance(m: number, unit: DistanceUnit, t: T, lang: string): string {
  const [short, perShort, long, perLong] = unit === 'metric' ? (['m', 1, 'km', 1000] as const) : unit === 'imperial' ? (['ft', 0.3048, 'mi', 1609.344] as const) : (['yd', 0.9144, 'mi', 1609.344] as const);
  const n = Math.max(10, Math.round(m / perShort / 10) * 10);
  if (n < 1000) return t(`voice.unit.${short}`, { n });
  return t(`voice.unit.${long}`, { n: (m / perLong).toLocaleString(lang, { maximumFractionDigits: 1 }) });
}

/** « au nord-est, azimut 45 degrés ». */
export const spokenBearing = (deg: number, unit: AngleUnit, t: T): string =>
  t('voice.bearing', { side: t(`voice.cardinal.${cardinal(deg)}`), azimuth: unit === 'mils' ? t('voice.unit.mils', { n: toMils(deg) }) : t('voice.unit.deg', { n: Math.round(deg) % 360 }) });

/** Faction dessinée : un point de coordination ou une mission n'en a pas, même si l'objet en garde une par défaut. */
export const factionOf = (style: { affiliation: string }, entry: IconEntry | undefined): string | null =>
  entry && !isColorable(entry) && (entry.files as Record<string, string | undefined>)[style.affiliation] ? style.affiliation : null;

/**
 * Marqueurs qui viennent d'entrer dans le rayon, le plus proche d'abord. `near` retient ceux déjà annoncés : un marqueur
 * ne se redit qu'après être franchement sorti (20 % et 20 m de plus), sinon le flou du GPS le répéterait.
 */
export function takeNear<I extends { id: string; at: LonLat }>(items: readonly I[], me: LonLat, range: number, near: Set<string>): Array<I & { meters: number }> {
  const measured = items.map((i) => ({ ...i, meters: distance(me, i.at) }));
  const still = new Set(measured.filter((i) => near.has(i.id) && i.meters <= range * 1.2 + 20).map((i) => i.id));
  const entered = measured.filter((i) => i.meters <= range && !still.has(i.id)).sort((a, b) => a.meters - b.meters);
  near.clear();
  for (const id of [...still, ...entered.map((i) => i.id)]) near.add(id);
  return entered;
}
