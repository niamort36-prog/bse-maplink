import { expect, it } from 'vitest';
import { z } from 'zod';
import * as shared from '../index.js';

it('une modification ne porte que ce qui est envoyé, sans valeur par défaut (D118)', () => {
  expect(shared.teamPatchSchema.parse({ name: 'Bleus' })).toEqual({ name: 'Bleus' });
  expect(shared.updateMapObjectSchema.parse({ style: { width: 4 } })).toEqual({ style: { width: 4 } });
  expect(shared.zonePatchSchema.parse({ style: { width: 4 } })).toEqual({ style: { width: 4 } });
  // Les bornes restent vérifiées.
  expect(shared.teamPatchSchema.safeParse({ color: 'rouge' }).success).toBe(false);
});

it('aucun schéma de modification ne remplit un corps vide', () => {
  const patches = Object.entries(shared).filter(([name, s]) => /^update|Patch/.test(name) && s instanceof z.ZodType) as Array<[string, z.ZodType]>;
  expect(patches.length).toBeGreaterThan(5);
  for (const [name, schema] of patches) {
    const r = schema.safeParse({});
    if (r.success) expect(r.data, name).toEqual({});
  }
});
