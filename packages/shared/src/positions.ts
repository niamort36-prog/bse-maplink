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

export function shouldSendPosition(last: Fixed | null, next: Fixed, policy: SendPolicy): boolean {
  if (!last) return true;
  const elapsed = next.at - last.at;
  if (elapsed < policy.intervalMs) return false;
  if (elapsed >= policy.heartbeatMs) return true;
  return distanceMeters(last, next) >= policy.minMoveMeters;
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
