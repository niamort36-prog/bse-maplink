import { distanceMeters } from './geo.js';

/**
 * Cadence d'envoi du GPS (§7) : toutes les `intervalMs`, seulement si l'on a
 * bougé de plus de `minMoveMeters` ; un battement toutes les `heartbeatMs`
 * prouve qu'on est toujours là même immobile.
 */
export interface SendPolicy {
  intervalMs: number;
  minMoveMeters: number;
  heartbeatMs: number;
}

export const SEND_POLICY: Record<'normal' | 'economy', SendPolicy> = {
  normal: { intervalMs: 3_000, minMoveMeters: 5, heartbeatMs: 30_000 },
  economy: { intervalMs: 10_000, minMoveMeters: 15, heartbeatMs: 60_000 },
};

export interface Fixed {
  lon: number;
  lat: number;
  at: number;
}

/** Plafond du seuil de déplacement tiré de la précision : un GPS médiocre ne doit pas figer un joueur qui marche. */
export const MAX_NOISE_METERS = 20;

/**
 * Faut-il envoyer cette position ? Un joueur immobile ne doit pas émettre toutes les 3 s parce que le GPS
 * « tremble » (D109) : le déplacement doit dépasser `minMoveMeters`, et aussi la moitié de la précision du relevé
 * (plafonnée à `MAX_NOISE_METERS`). Le battement prouve qu'on est toujours là.
 */
export function shouldSendPosition(last: Fixed | null, next: Fixed & { accuracy?: number | null }, policy: SendPolicy): boolean {
  if (!last) return true;
  const elapsed = next.at - last.at;
  if (elapsed < policy.intervalMs) return false;
  if (elapsed >= policy.heartbeatMs) return true;
  const noise = next.accuracy && next.accuracy > 0 ? Math.min(next.accuracy / 2, MAX_NOISE_METERS) : 0;
  return distanceMeters(last, next) >= Math.max(policy.minMoveMeters, noise);
}

/** Au-delà, un déplacement est une téléportation GPS (§9) : ~200 km/h, bien plus qu'un joueur à pied ou en véhicule de terrain. */
export const MAX_PLAUSIBLE_SPEED_MS = 55;
/** En dessous de cette distance, on ne juge pas : le bruit GPS seul peut y produire des « vitesses » absurdes. */
const NOISE_FLOOR_METERS = 100;

export function isTeleport(prev: Fixed, next: Fixed): boolean {
  const meters = distanceMeters(prev, next);
  if (meters < NOISE_FLOOR_METERS) return false;
  const seconds = Math.max((next.at - prev.at) / 1000, 1);
  return meters / seconds > MAX_PLAUSIBLE_SPEED_MS;
}

/** Une position plus vieille que cela s'affiche estompée (§2 : membre ≠ connecté). */
export const STALE_AFTER_MS = 60_000;

/* ---------- Trace hors ligne (§7 : rien n'est perdu pendant une coupure) ---------- */

/** Points gardés au plus pendant une coupure (≈ 1 h en cadence normale, moins si immobile). */
export const BACKLOG_MAX_POINTS = 1_200;
/** Un point plus vieux que cela n'est plus accepté. */
export const BACKLOG_MAX_AGE_MS = 72 * 3600_000;

export interface BacklogPoint extends Fixed {
  accuracy: number | null;
  heading: number | null;
}

/**
 * Ajoute un relevé à la trace hors ligne, à la même cadence que l'envoi en
 * direct ; au-delà du plafond, les plus anciens partent. Pur.
 */
export function pushBacklog(backlog: readonly BacklogPoint[], point: BacklogPoint, policy: SendPolicy): BacklogPoint[] {
  const last = backlog.at(-1) ?? null;
  if (!shouldSendPosition(last, point, policy)) return backlog as BacklogPoint[];
  const next = [...backlog, point];
  return next.length > BACKLOG_MAX_POINTS ? next.slice(next.length - BACKLOG_MAX_POINTS) : next;
}

/**
 * Ce que le serveur garde d'une trace reçue au retour du réseau : points
 * datés entre `after` (dernière position connue) et `now`, triés, espacés
 * d'au moins une seconde, sans saut invraisemblable. Pur.
 */
export function cleanBacklog(points: readonly BacklogPoint[], after: Fixed | null, now: number): BacklogPoint[] {
  const floor = Math.max(after?.at ?? 0, now - BACKLOG_MAX_AGE_MS);
  const sorted = points.filter((p) => p.at > floor && p.at <= now).sort((a, b) => a.at - b.at);
  const out: BacklogPoint[] = [];
  let prev: Fixed | null = after;
  for (const p of sorted) {
    if (prev && p.at - prev.at < 1_000) continue;
    if (prev && isTeleport(prev, p)) continue;
    out.push(p);
    prev = p;
  }
  return out;
}
