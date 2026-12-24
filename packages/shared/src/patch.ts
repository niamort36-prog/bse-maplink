import { z } from 'zod';

/**
 * Schéma d'une modification : comme `.partial()`, mais un champ absent reste absent. Depuis zod 4, `.partial()`
 * remet la valeur par défaut des champs non envoyés : renommer une équipe lui rendait sa couleur d'origine (D118).
 */
export function patchOf<S extends z.ZodObject>(schema: S): ReturnType<S['partial']> {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([k, v]) => [k, v instanceof z.ZodDefault ? v.removeDefault() : v]));
  return z.object(shape).partial() as ReturnType<S['partial']>;
}
