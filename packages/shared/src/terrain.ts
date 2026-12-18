import { z } from 'zod';
import { OVERLAYS_PER_GAME, overlayPlacementSchema } from './overlay.js';

/*
 * Terrains enregistrés (D96) : un modèle de partie rangé au compte de l'orga
 * (emprise, fond, réglages et modes, équipes, grades, unités, perks, marqueurs
 * et dessins de l'orga, zones, drapeaux), rechargé dans une partie en brouillon.
 * Les identifiants y restent ceux de la partie d'origine : le serveur les
 * renouvelle au chargement et réécrit toutes leurs mentions.
 */

const geometrySchema = z.object({ type: z.string(), coordinates: z.unknown() });
const obj = z.record(z.string(), z.unknown());

export const terrainDataSchema = z.object({
  version: z.literal(1),
  bounds: geometrySchema.nullable(),
  defaultBasemap: z.string(),
  settings: obj,
  teams: z.array(z.object({ id: z.string(), name: z.string().min(1).max(60), color: z.string().max(20), defaultSidc: z.string().nullable() })).max(20),
  ranks: z.array(z.object({ level: z.number().int().min(2).max(5), label: z.string().max(40) })).max(10),
  units: z
    .array(
      z.object({
        id: z.string(),
        teamId: z.string(),
        parentId: z.string().nullable(),
        kind: z.string().max(30),
        name: z.string().max(60),
        symbol: z.string().max(40),
        sidc: z.string().nullable(),
        radioFrequency: z.string().nullable(),
        color: z.string().nullable(),
      }),
    )
    .max(500),
  perkGrants: z
    .array(z.object({ teamId: z.string(), perkId: z.string(), uses: z.number().int().nullable(), allowedLevels: z.array(z.number().int()), cooldownSec: z.number().int(), params: obj }))
    .max(200),
  objects: z
    .array(z.object({ kind: z.string(), geometry: geometrySchema, style: obj, label: z.string(), comment: z.string(), shareScope: z.string(), teamId: z.string().nullable() }))
    .max(2000),
  zones: z
    .array(z.object({ id: z.string(), name: z.string(), shape: z.string(), type: z.string(), geometry: geometrySchema, style: obj, visibility: obj, triggers: z.array(obj) }))
    .max(500),
  flags: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        lon: z.number(),
        lat: z.number(),
        ownerTeamId: z.string().nullable(),
        orgaLocked: z.boolean(),
        prerequisites: obj,
        tagId: z.string().nullable(),
        value: z.number().int(),
      }),
    )
    .max(200),
  /** Images superposées (D100), image comprise (base64). Absent des terrains plus anciens. */
  overlays: z
    .array(
      z.object({
        name: z.string(),
        image: z.string(),
        imageWidth: z.number().int(),
        imageHeight: z.number().int(),
        placement: overlayPlacementSchema,
        visibility: z.string(),
        teamId: z.string().nullable(),
      }),
    )
    .max(OVERLAYS_PER_GAME)
    .default([]),
});
export type TerrainData = z.infer<typeof terrainDataSchema>;

/** Ce que montre la liste : de quoi reconnaître un terrain sans le charger. */
export const terrainSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  teams: z.array(z.string()),
  counts: z.object({ objects: z.number().int(), zones: z.number().int(), flags: z.number().int(), units: z.number().int() }),
  modes: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TerrainSummary = z.infer<typeof terrainSummarySchema>;

export const terrainSchema = terrainSummarySchema.extend({ data: terrainDataSchema });
export type Terrain = z.infer<typeof terrainSchema>;

/** Enregistrer la partie comme terrain : nouveau, ou par-dessus un terrain existant. */
export const saveTerrainSchema = z.object({ name: z.string().trim().min(1).max(80), terrainId: z.uuid().nullable().default(null) });
/** Importer un terrain exporté (fichier JSON), éventuellement d'un autre orga. */
export const importTerrainSchema = z.object({ name: z.string().trim().min(1).max(80), data: terrainDataSchema });
export const applyTerrainSchema = z.object({ terrainId: z.uuid() });
export const applyTerrainResultSchema = z.object({
  teams: z.number().int(),
  units: z.number().int(),
  objects: z.number().int(),
  zones: z.number().int(),
  flags: z.number().int(),
  overlays: z.number().int().default(0),
  /** Réglages laissés de côté (ex. escorté : un joueur n'est pas dans un terrain). */
  skipped: z.array(z.string()),
});
export type ApplyTerrainResult = z.infer<typeof applyTerrainResultSchema>;

/** Remplace partout (clés comprises) les identifiants connus par leurs nouveaux. Pur. */
export function remapIds<T>(value: T, ids: ReadonlyMap<string, string>): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return ids.get(v) ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [ids.get(k) ?? k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
