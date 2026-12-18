import { z } from 'zod';

/*
 * Profils d'options (D95) : l'orga choisit, partie par partie, les outils que les
 * joueurs ont sur le téléphone. Le serveur refuse ce qu'il arbitre (marqueurs,
 * photos) ; les outils locaux (D38) disparaissent de l'interface.
 */

export const PLAYER_FEATURES = ['markers', 'photos', 'measure', 'route', 'lineOfSight', 'bloodhound', 'grid', 'coords'] as const;
export type PlayerFeature = (typeof PLAYER_FEATURES)[number];
export const playerFeatureSchema = z.enum(PLAYER_FEATURES);

/** Profils prêts à l'emploi : ce qu'ils retirent. « Personnalisé » = tout autre choix. */
export const FEATURE_PROFILES = {
  complete: [],
  realistic: ['lineOfSight', 'bloodhound', 'route'],
  minimal: ['photos', 'measure', 'route', 'lineOfSight', 'bloodhound', 'grid'],
} as const satisfies Record<string, readonly PlayerFeature[]>;
export type FeatureProfile = keyof typeof FEATURE_PROFILES;

/** Le profil qui correspond exactement aux options retirées, sinon null (personnalisé). Pur. */
export function profileOf(disabled: readonly string[]): FeatureProfile | null {
  const set = new Set(disabled);
  for (const [id, list] of Object.entries(FEATURE_PROFILES) as Array<[FeatureProfile, readonly string[]]>) {
    if (list.length === set.size && list.every((f) => set.has(f))) return id;
  }
  return null;
}

/** Lit les options retirées d'une partie, sans rien d'inconnu. */
export function disabledFeaturesOf(settings: unknown): PlayerFeature[] {
  const raw = (settings as { disabledFeatures?: unknown } | null)?.disabledFeatures;
  return Array.isArray(raw) ? PLAYER_FEATURES.filter((f) => raw.includes(f)) : [];
}
