import type { LonLat } from '../objects/geometry';
import { distance } from '../objects/geometry';

/** Au-delà de ce déplacement, on émet plus tôt (au plus une fois toutes les 30 s). */
const MOVED_M = 50;
const MIN_GAP_MS = 30_000;

/**
 * Faut-il émettre ma position par la radio maintenant ? Le canal LoRa est lent
 * et partagé par toute l'équipe : on s'en tient à l'intervalle choisi, sauf
 * grand déplacement. Pur.
 */
export function shouldSendPosition(last: { at: number; at_pos: LonLat } | null, now: number, pos: LonLat, intervalMs: number): boolean {
  if (!last) return true;
  const gap = now - last.at;
  if (gap >= intervalMs) return true;
  return gap >= MIN_GAP_MS && distance(last.at_pos, pos) >= MOVED_M;
}

/** File de relais tenue hors réseau : une entrée par clé, les plus anciennes sortent d'abord. Pur. */
export function enqueue<T>(queue: readonly (T & { key: string })[], item: T & { key: string }, max = 300): (T & { key: string })[] {
  if (queue.some((q) => q.key === item.key)) return queue.slice();
  const next = [...queue, item];
  return next.length > max ? next.slice(next.length - max) : next;
}
