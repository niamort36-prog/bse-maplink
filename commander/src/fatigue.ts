import type { LiveMember } from '@bse/shared';
import { distance, type LonLat } from '@web/objects/geometry';

/*
 * Fatigue théorique d'un joueur, tirée de ses seules positions : kilomètres-effort des randonneurs (100 m de montée comptent
 * comme 1 km de plat), course et charge en plus, repos en moins. Une estimation : un joueur qui dit être fatigué a raison.
 */
export interface Effort {
  at: number;
  /** null après un redémarrage : les positions ne vont pas sur le disque. */
  p: LonLat | null;
  /** Kilomètres-effort pas encore récupérés. */
  km: number;
}

// shortcut: constantes choisies, pas mesurées sur de vrais joueurs ; à régler après une partie si l'IA relève trop tôt ou trop tard.
/** 100 % de fatigue. */
const FULL_KM = 12;
/** Repos : d'épuisé à frais en une heure et demie. */
const REST_KM_PER_MS = FULL_KM / (90 * 60_000);
const REST_AFTER_MS = 2 * 60_000;
/** En dessous, c'est le bruit du GPS. */
const STEP_M = 20;
const RUN_MS = 2.2;
/** Au-dessus : véhicule ou saut du GPS, donc pas d'effort. */
const VEHICLE_MS = 7;
const LOAD: Partial<Record<LiveMember['individualRole'], number>> = { mg: 1.3 };

export const TIRED = 60;
export const WORN = 35;

export function walk(prev: Effort | undefined, at: number, p: LonLat, o: { heightAt: (p: LonLat) => number | null; role: LiveMember['individualRole']; accuracy?: number | null; playing: boolean }): Effort {
  if (!prev?.p) return { at, p, km: prev?.km ?? 0 };
  const ms = at - prev.at;
  if (ms <= 0) return prev;
  const d = distance(prev.p, p);
  // Le point de départ reste le même au repos : une dérive lente finit par compter.
  if (d < Math.max(STEP_M, Math.min(o.accuracy ?? 0, 60))) return ms < REST_AFTER_MS ? prev : { at, p: prev.p, km: Math.max(0, prev.km - ms * REST_KM_PER_MS) };
  const speed = d / (ms / 1000);
  if (speed > VEHICLE_MS || !o.playing) return { at, p, km: prev.km };
  const [low, high] = [o.heightAt(prev.p), o.heightAt(p)];
  const climb = low === null || high === null ? 0 : Math.max(0, high - low);
  return { at, p, km: Math.min(FULL_KM, prev.km + (d / 1000 + climb / 100) * (speed > RUN_MS ? 2 : 1) * (LOAD[o.role] ?? 1)) };
}

/** Fatigue en %, repos depuis la dernière position compris : un téléphone immobile n'en envoie presque plus. */
export function percent(e: Effort, now: number): number {
  const rest = now - e.at >= REST_AFTER_MS && e.p ? (now - e.at) * REST_KM_PER_MS : 0;
  return Math.round((Math.max(0, e.km - rest) / FULL_KM) * 100);
}

export const fatigueLabel = (pct: number) => (pct >= TIRED ? 'FATIGUÉS' : pct >= WORN ? 'entamés' : 'frais');
