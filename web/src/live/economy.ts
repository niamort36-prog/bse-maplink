import type { BatteryInfo } from '../platform/battery';

/** Sous ce niveau, sans chargeur, l'économie se met en route d'elle-même (§7). */
export const LOW_BATTERY = 0.2;

/**
 * Économie effective : choisie par le joueur, ou automatique sur batterie
 * faible. `auto` dit si c'est la batterie qui l'a décidée (pour l'afficher). Pur.
 */
export function effectiveEconomy(settings: { economy: boolean; economyAuto: boolean }, battery: BatteryInfo | null): { on: boolean; auto: boolean } {
  if (settings.economy) return { on: true, auto: false };
  const low = settings.economyAuto && battery !== null && !battery.charging && battery.level <= LOW_BATTERY;
  return { on: low, auto: low };
}
