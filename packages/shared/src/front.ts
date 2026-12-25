import { z } from 'zod';

/**
 * Ligne de front rattachée à une zone (D143), pour la Ruée et les drapeaux : la ligne s'arrête aux bords de la zone
 * et chaque camp y remplit sa part. Sans zone, la ligne reste libre et rien n'est rempli.
 */
export const frontFields = {
  frontZoneId: z.uuid().nullable().default(null),
  /** Opacité du remplissage, 0 = la ligne seule. */
  frontFill: z.number().min(0).max(0.8).default(0.25),
};
