import { z } from 'zod';

/*
 * Images superposées à la carte (D100) : plan de bâtiment, vue aérienne, croquis…
 * importés par l'orga. L'image reste telle qu'envoyée ; son placement (centre,
 * largeur, rotation), son recadrage et son opacité sont des réglages, appliqués
 * par chaque appareil. Les fonctions ci-dessous sont pures : la console (poignées)
 * et la carte des joueurs calculent les mêmes coins.
 */

export type LonLat = [number, number];

/** Taille maximale d'une image envoyée (l'appareil la réduit avant). */
export const OVERLAY_MAX_BYTES = 4 * 1024 * 1024;
/** Côté maximal en pixels (taille de texture admise par les téléphones). */
export const OVERLAY_MAX_SIDE = 4096;
export const OVERLAYS_PER_GAME = 20;

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-85).max(85)]);

/** Partie gardée de l'image, en fractions de sa largeur et de sa hauteur (0,0 = coin haut gauche). */
export const overlayCropSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(0.01).max(1),
    h: z.number().min(0.01).max(1),
  })
  .refine((c) => c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001, { message: 'Recadrage hors de l\'image.' });
export type OverlayCrop = z.infer<typeof overlayCropSchema>;
export const FULL_CROP: OverlayCrop = { x: 0, y: 0, w: 1, h: 1 };

/** Placement de la partie visible (recadrée) : centre, largeur au sol, rotation horaire depuis le nord. */
export const overlayPlacementSchema = z.object({
  center: lonLat,
  widthM: z.number().min(1).max(50_000),
  rotation: z.number().min(-360).max(360),
  crop: overlayCropSchema,
  opacity: z.number().min(0).max(1),
});
export type OverlayPlacement = z.infer<typeof overlayPlacementSchema>;

/** Qui voit l'image : tout le monde, une équipe (et les orgas), les orgas seulement. */
export const OVERLAY_VISIBILITIES = ['all', 'team', 'orga'] as const;
export const overlayVisibilitySchema = z.enum(OVERLAY_VISIBILITIES);

export const overlaySchema = overlayPlacementSchema.extend({
  id: z.uuid(),
  name: z.string(),
  mime: z.string(),
  imageWidth: z.number().int(),
  imageHeight: z.number().int(),
  visibility: overlayVisibilitySchema,
  teamId: z.uuid().nullable(),
  /** Ordre d'empilement : les plus grands par-dessus. */
  order: z.number().int(),
  updatedAt: z.string(),
});
export type MapOverlay = z.infer<typeof overlaySchema>;

const nameSchema = z.string().trim().min(1).max(80);

/** Envoi d'une image (base64), déjà réduite par l'appareil ; placement facultatif. */
export const createOverlaySchema = z.object({
  id: z.uuid(),
  name: nameSchema,
  image: z.string().min(16),
  imageWidth: z.number().int().min(1).max(OVERLAY_MAX_SIDE),
  imageHeight: z.number().int().min(1).max(OVERLAY_MAX_SIDE),
  placement: overlayPlacementSchema.partial().extend({ center: lonLat, widthM: overlayPlacementSchema.shape.widthM }),
  visibility: overlayVisibilitySchema.default('all'),
  teamId: z.uuid().nullable().default(null),
});
export type CreateOverlay = z.infer<typeof createOverlaySchema>;

export const updateOverlaySchema = overlayPlacementSchema.partial().extend({
  name: nameSchema.optional(),
  visibility: overlayVisibilitySchema.optional(),
  teamId: z.uuid().nullable().optional(),
  order: z.number().int().min(0).max(1000).optional(),
});
export type UpdateOverlay = z.infer<typeof updateOverlaySchema>;

export const overlayListSchema = z.object({ overlays: z.array(overlaySchema) });

/* ---------- Géométrie (pure) ---------- */

const M_PER_DEG_LAT = 111_320;
const rad = (d: number) => (d * Math.PI) / 180;

/** Point à `east` / `north` mètres d'un autre (plan local, assez juste à l'échelle d'un terrain). */
export function offsetLonLat([lon, lat]: LonLat, east: number, north: number): LonLat {
  return [lon + east / (M_PER_DEG_LAT * Math.cos(rad(lat))), lat + north / M_PER_DEG_LAT];
}

/** Mètres est / nord d'un point par rapport à un autre. */
export function localOffset([lon0, lat0]: LonLat, [lon, lat]: LonLat): { east: number; north: number } {
  return { east: (lon - lon0) * M_PER_DEG_LAT * Math.cos(rad(lat0)), north: (lat - lat0) * M_PER_DEG_LAT };
}

/** Rotation d'un vecteur du repère de l'image (x vers la droite, y vers le haut) dans le repère est / nord. */
function rotate(x: number, y: number, rotationDeg: number): { east: number; north: number } {
  const a = rad(rotationDeg);
  // Rotation horaire (comme un azimut) : le haut de l'image pointe vers `rotation`.
  return { east: x * Math.cos(a) + y * Math.sin(a), north: -x * Math.sin(a) + y * Math.cos(a) };
}

type Sized = Pick<MapOverlay, 'imageWidth' | 'imageHeight'> & OverlayPlacement;

/** Hauteur au sol de la partie visible, d'après les proportions de l'image recadrée. */
export function overlayHeightM(o: Sized): number {
  return (o.widthM * (o.crop.h * o.imageHeight)) / (o.crop.w * o.imageWidth);
}

/** Point du plan local de l'image (mètres depuis le centre, x à droite, y en haut) → coordonnées. */
export function overlayPoint(o: Sized, x: number, y: number): LonLat {
  const v = rotate(x, y, o.rotation);
  return offsetLonLat(o.center, v.east, v.north);
}

/** Coins de la partie visible : haut gauche, haut droit, bas droit, bas gauche (ordre de MapLibre). */
export function overlayCorners(o: Sized): [LonLat, LonLat, LonLat, LonLat] {
  const hw = o.widthM / 2;
  const hh = overlayHeightM(o) / 2;
  return [overlayPoint(o, -hw, hh), overlayPoint(o, hw, hh), overlayPoint(o, hw, -hh), overlayPoint(o, -hw, -hh)];
}

/** Poignée de rotation : au-dessus du bord haut, au milieu. */
export function rotationHandle(o: Sized): LonLat {
  const hh = overlayHeightM(o) / 2;
  return overlayPoint(o, 0, hh + Math.max(8, o.widthM * 0.12));
}

/** Rotation donnée par la poignée posée en `p` (azimut du centre vers elle). */
export function rotationFrom(o: Sized, p: LonLat): number {
  const { east, north } = localOffset(o.center, p);
  if (Math.hypot(east, north) < 0.01) return o.rotation;
  const deg = (Math.atan2(east, north) * 180) / Math.PI;
  return Math.round(deg * 10) / 10;
}

/** Largeur donnée par un coin posé en `p`, proportions gardées (le centre ne bouge pas). */
export function widthFrom(o: Sized, p: LonLat): number {
  const { east, north } = localOffset(o.center, p);
  const halfDiag = Math.hypot(east, north);
  const ratio = overlayHeightM(o) / o.widthM;
  const w = (2 * halfDiag) / Math.hypot(1, ratio);
  return Math.min(50_000, Math.max(1, Math.round(w * 10) / 10));
}

/**
 * Nouveau recadrage sans que l'image bouge sur le terrain : l'échelle (mètres par
 * pixel) et la rotation restent, le centre et la largeur suivent la partie gardée.
 */
export function recrop(o: Sized, crop: OverlayCrop): Pick<OverlayPlacement, 'center' | 'widthM' | 'crop'> {
  const mPerPx = o.widthM / (o.crop.w * o.imageWidth);
  const dxPx = (crop.x + crop.w / 2 - (o.crop.x + o.crop.w / 2)) * o.imageWidth;
  const dyPx = (crop.y + crop.h / 2 - (o.crop.y + o.crop.h / 2)) * o.imageHeight;
  const v = rotate(dxPx * mPerPx, -dyPx * mPerPx, o.rotation);
  return { center: offsetLonLat(o.center, v.east, v.north), widthM: Math.max(1, mPerPx * crop.w * o.imageWidth), crop };
}

/** Placement de départ : centré sur la vue, sur une largeur donnée, sans rotation ni recadrage. */
export function initialPlacement(center: LonLat, widthM: number): OverlayPlacement {
  return { center, widthM: Math.min(50_000, Math.max(1, Math.round(widthM))), rotation: 0, crop: FULL_CROP, opacity: 0.75 };
}

/** L'image est-elle visible de ce spectateur ? */
export function overlayVisibleTo(o: Pick<MapOverlay, 'visibility' | 'teamId'>, viewer: { orga: true } | { orga: false; teamId: string | null }): boolean {
  if (viewer.orga) return true;
  if (o.visibility === 'all') return true;
  return o.visibility === 'team' && !!o.teamId && o.teamId === viewer.teamId;
}
