import { z } from 'zod';
import { patchOf } from './patch.js';
import { LEVEL } from './roles.js';
import { isInSubtree, type UnitNode } from './orbat.js';

/*
 * Marqueurs et dessins (§4.5, §4.6). Un objet appartient à un membre, a une
 * portée de partage, et chaque modification est horodatée par le serveur.
 */

export const MAP_OBJECT_KINDS = ['marker', 'line', 'arrow', 'polygon', 'rectangle', 'circle', 'photo'] as const;
export type MapObjectKind = (typeof MAP_OBJECT_KINDS)[number];

/**
 * Partage (§4.5) : moi seul, mon escouade, mon équipe, un destinataire.
 * `all` (toutes les équipes) est réservé à l'orga, qui prépare sa carte :
 * pour elle, `self` = orgas seulement et `team` = l'équipe choisie (`teamId`).
 */
export const SHARE_SCOPES = ['self', 'unit', 'team', 'player', 'all'] as const;
/** Portées offertes à l'orga, qui n'a ni escouade ni coéquipier. */
export const ORGA_SHARE_SCOPES = ['all', 'team', 'self'] as const satisfies readonly ShareScope[];
export type ShareScope = (typeof SHARE_SCOPES)[number];

export const MARKER_AFFILIATIONS = ['friend', 'hostile', 'neutral', 'unknown'] as const;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/**
 * Motif d'un trait ou d'un bord (en plus du plein et des pointillés) : barbelés
 * et fortification, d'après les dessins fournis dans assets/icons.
 */
export const LINE_PATTERNS = ['none', 'barbed', 'fortified'] as const;
export type LinePattern = (typeof LINE_PATTERNS)[number];
/** Remplissage d'une surface : plein, grillagé ou hachuré. */
export const FILL_PATTERNS = ['solid', 'grid', 'hatch'] as const;
export type FillPattern = (typeof FILL_PATTERNS)[number];
/** Forme d'une flèche : trait simple avec pointe pleine, ou axe d'effort (double trait, pointe en contour). */
export const ARROW_STYLES = ['line', 'axis'] as const;
export type ArrowStyle = (typeof ARROW_STYLES)[number];
const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const pointGeometrySchema = z.object({ type: z.literal('Point'), coordinates: lonLat });
export const lineGeometrySchema = z.object({ type: z.literal('LineString'), coordinates: z.array(lonLat).min(2).max(500) });
export const polygonGeometrySchema = z.object({
  type: z.literal('Polygon'),
  coordinates: z.array(z.array(lonLat).min(4).max(500)).length(1),
});
export const mapGeometrySchema = z.discriminatedUnion('type', [pointGeometrySchema, lineGeometrySchema, polygonGeometrySchema]);
export type MapGeometry = z.infer<typeof mapGeometrySchema>;

/** Géométrie attendue pour chaque sorte d'objet ; un cercle = un centre + un rayon. */
export const GEOMETRY_OF_KIND: Record<MapObjectKind, MapGeometry['type']> = {
  marker: 'Point',
  circle: 'Point',
  photo: 'Point',
  line: 'LineString',
  arrow: 'LineString',
  polygon: 'Polygon',
  rectangle: 'Polygon',
};

export const mapObjectStyleSchema = z.object({
  /** Clé d'icône du catalogue assets/icons (marqueurs). */
  iconKey: z.string().max(80).nullable().default(null),
  affiliation: z.enum(MARKER_AFFILIATIONS).default('unknown'),
  /** Couleur libre (dessins, mesures de coordination). */
  color: hexColor.default('#FFD24D'),
  width: z.number().min(1).max(12).default(3),
  dashed: z.boolean().default(false),
  pattern: z.enum(LINE_PATTERNS).default('none'),
  fill: z.boolean().default(false),
  fillPattern: z.enum(FILL_PATTERNS).default('solid'),
  arrowStyle: z.enum(ARROW_STYLES).default('line'),
  fillOpacity: z.number().min(0).max(1).default(0.2),
  /** Rayon d'un cercle, en mètres. */
  radius: z.number().min(1).max(50_000).nullable().default(null),
  /** Photo posée sur la carte (D64) : image envoyée avant l'objet (`POST /photos`). */
  photoId: z.uuid().nullable().default(null),
  /** Heure de pose écrite à côté de l'objet sur la carte. L'orga la masque par défaut (D70). */
  showTime: z.boolean().default(true),
});
export type MapObjectStyle = z.infer<typeof mapObjectStyleSchema>;

/** Style enregistré avant l'ajout d'un champ : on complète avec les valeurs par défaut. */
export const objectStyleWithDefaults = (raw: unknown): MapObjectStyle => ({ ...mapObjectStyleSchema.parse({}), ...(raw as object) });

const objectFields = {
  kind: z.enum(MAP_OBJECT_KINDS),
  geometry: mapGeometrySchema,
  style: mapObjectStyleSchema,
  label: z.string().trim().max(60).default(''),
  comment: z.string().trim().max(500).default(''),
  shareScope: z.enum(SHARE_SCOPES).default('team'),
  recipientMembershipId: z.uuid().nullable().default(null),
  /** Équipe destinataire d'un objet de l'orga partagé à une équipe ; ignoré pour un joueur (la sienne). */
  teamId: z.uuid().nullable().default(null),
};

/** Création : l'id vient du client, pour qu'un renvoi depuis la file hors ligne soit sans effet (idempotent). */
export const createMapObjectSchema = z
  .object({ id: z.uuid(), ...objectFields })
  .refine((o) => GEOMETRY_OF_KIND[o.kind] === o.geometry.type, { message: 'Géométrie incompatible avec le type.', path: ['geometry'] })
  .refine((o) => o.kind !== 'circle' || (o.style.radius ?? 0) > 0, { message: 'Un cercle a besoin d\'un rayon.', path: ['style', 'radius'] })
  .refine((o) => o.kind !== 'photo' || !!o.style.photoId, { message: 'Une photo a besoin de son image.', path: ['style', 'photoId'] })
  .refine((o) => (o.shareScope === 'player') === (o.recipientMembershipId !== null), {
    message: 'Un destinataire est requis pour un partage à une personne, et seulement dans ce cas.',
    path: ['recipientMembershipId'],
  });
export type CreateMapObject = z.input<typeof createMapObjectSchema>;

export const updateMapObjectSchema = patchOf(
  z.object({
    geometry: mapGeometrySchema,
    style: patchOf(mapObjectStyleSchema),
    label: objectFields.label,
    comment: objectFields.comment,
    shareScope: objectFields.shareScope,
    recipientMembershipId: objectFields.recipientMembershipId,
    teamId: objectFields.teamId,
  }),
);
export type UpdateMapObject = z.infer<typeof updateMapObjectSchema>;

export const mapObjectSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  kind: z.enum(MAP_OBJECT_KINDS),
  geometry: mapGeometrySchema,
  style: mapObjectStyleSchema,
  label: z.string(),
  comment: z.string(),
  shareScope: z.enum(SHARE_SCOPES),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  recipientMembershipId: z.uuid().nullable(),
  ownerMembershipId: z.uuid().nullable(),
  ownerName: z.string(),
  /** Horodatages serveur ; la carte affiche `updatedAt` (§4.5). */
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type MapObject = z.infer<typeof mapObjectSchema>;

/** Qui regarde ou agit : un orga (tout) ou un membre d'une partie. */
export type ObjectActor =
  | { kind: 'orga' }
  | { kind: 'member'; membershipId: string; teamId: string | null; unitId: string | null; level: number };

/** L'objet tel que les règles en ont besoin. */
export interface ObjectFacts {
  shareScope: ShareScope;
  teamId: string | null;
  unitId: string | null;
  recipientMembershipId: string | null;
  ownerMembershipId: string | null;
  /** Niveau du propriétaire, pour la règle hiérarchique. */
  ownerLevel: number | null;
}

/**
 * Visibilité (§4.5). « Mon escouade » = l'unité du propriétaire et ses
 * sous-unités. L'orga voit tout. Une autre équipe ne voit jamais rien.
 */
export function canSeeObject(actor: ObjectActor, obj: ObjectFacts, units: readonly UnitNode[]): boolean {
  if (actor.kind === 'orga') return true;
  if (obj.ownerMembershipId === actor.membershipId) return true;
  switch (obj.shareScope) {
    case 'self':
      return false;
    case 'all':
      return true;
    case 'player':
      return obj.recipientMembershipId === actor.membershipId;
    case 'team':
      return obj.teamId !== null && obj.teamId === actor.teamId;
    case 'unit':
      return (
        obj.teamId === actor.teamId && obj.unitId !== null && actor.unitId !== null && isInSubtree(units, obj.unitId, actor.unitId)
      );
  }
}

/**
 * Droits d'édition (§4.5) : le propriétaire ; un supérieur hiérarchique de la
 * même équipe (le commandant partout, en dessous dans sa branche) ; l'orga tout.
 * Il faut aussi voir l'objet : on ne modifie pas ce qu'on ne voit pas.
 */
export function canEditObject(actor: ObjectActor, obj: ObjectFacts, ownerUnitId: string | null, units: readonly UnitNode[]): boolean {
  if (actor.kind === 'orga') return true;
  if (obj.ownerMembershipId === actor.membershipId) return true;
  if (!canSeeObject(actor, obj, units)) return false;
  if (obj.ownerLevel === null || actor.level >= obj.ownerLevel) return false;
  if (actor.teamId === null || actor.teamId !== obj.teamId) return false;
  if (actor.level <= LEVEL.commander) return true;
  return actor.unitId !== null && ownerUnitId !== null && isInSubtree(units, actor.unitId, ownerUnitId);
}

/* ---------- Photos sur la carte (D64) ---------- */

/** Taille maximale d'une photo, une fois réduite par l'appareil (octets). */
export const PHOTO_MAX_BYTES = 3_000_000;
export const PHOTO_THUMB_MAX_BYTES = 150_000;
const base64 = (maxBytes: number) => z.string().max(Math.ceil((maxBytes * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Image en base64 attendue.');

/**
 * Envoi d'une photo : l'appareil la réduit (grand côté 1600 px) et fabrique la
 * vignette lui-même. L'id vient du client : un renvoi est sans effet.
 */
export const uploadPhotoSchema = z.object({
  id: z.uuid(),
  /** JPEG, PNG ou WebP, en base64. */
  full: base64(PHOTO_MAX_BYTES),
  thumb: base64(PHOTO_THUMB_MAX_BYTES),
});
export type UploadPhoto = z.infer<typeof uploadPhotoSchema>;
