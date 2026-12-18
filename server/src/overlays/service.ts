import { and, asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  FULL_CROP,
  OVERLAY_MAX_BYTES,
  OVERLAYS_PER_GAME,
  overlayPlacementSchema,
  overlayVisibleTo,
  type CreateOverlay,
  type MapOverlay,
  type OverlayPlacement,
  type UpdateOverlay,
} from '@bse/shared';
import { mapOverlays, teams } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';
import { imageMime } from '../objects/routes.js';

type Row = typeof mapOverlays.$inferSelect;
export type OverlayViewer = { orga: true } | { orga: false; teamId: string | null };

function toOverlay(r: Row): MapOverlay {
  const p = r.placement as unknown as OverlayPlacement;
  return {
    id: r.id,
    name: r.name,
    mime: r.mime,
    imageWidth: r.imageWidth,
    imageHeight: r.imageHeight,
    center: p.center,
    widthM: p.widthM,
    rotation: p.rotation,
    crop: p.crop ?? FULL_CROP,
    opacity: p.opacity,
    visibility: r.visibility as MapOverlay['visibility'],
    teamId: r.teamId,
    order: r.sortOrder,
    updatedAt: r.updatedAt.toISOString(),
  };
}

/**
 * Images superposées à la carte (D100). Seul l'orga les pose et les règle ; chaque room
 * reçoit la liste qu'elle a le droit de voir (tous / une équipe / orgas), image comprise
 * seulement sur demande, par la route qui contrôle la même visibilité.
 */
export class OverlayService {
  constructor(private readonly app: FastifyInstance) {}

  private async rows(gameId: string): Promise<Row[]> {
    return this.app.db.select().from(mapOverlays).where(eq(mapOverlays.gameId, gameId)).orderBy(asc(mapOverlays.sortOrder), asc(mapOverlays.createdAt));
  }

  async list(gameId: string, viewer: OverlayViewer): Promise<MapOverlay[]> {
    return (await this.rows(gameId)).map(toOverlay).filter((o) => overlayVisibleTo(o, viewer));
  }

  /** L'image, si ce spectateur voit l'overlay. */
  async image(gameId: string, id: string, viewer: OverlayViewer): Promise<{ mime: string; data: Buffer }> {
    const [row] = await this.app.db.select().from(mapOverlays).where(and(eq(mapOverlays.id, id), eq(mapOverlays.gameId, gameId)));
    if (!row || !overlayVisibleTo({ visibility: row.visibility as MapOverlay['visibility'], teamId: row.teamId }, viewer)) throw notFound('Image introuvable.');
    return { mime: row.mime, data: row.image };
  }

  private async checkTeam(gameId: string, visibility: string, teamId: string | null): Promise<string | null> {
    if (visibility !== 'team') return null;
    if (!teamId) throw new HttpError(400, 'VALIDATION', 'Choisissez l\'équipe qui voit l\'image.');
    const [t] = await this.app.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, teamId), eq(teams.gameId, gameId)));
    if (!t) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    return teamId;
  }

  async create(gameId: string, input: CreateOverlay): Promise<MapOverlay> {
    const image = Buffer.from(input.image, 'base64');
    const mime = imageMime(image);
    if (!mime) throw new HttpError(400, 'VALIDATION', 'Image JPEG, PNG ou WebP attendue.');
    if (image.length > OVERLAY_MAX_BYTES) throw new HttpError(400, 'VALIDATION', 'Image trop lourde.');
    const [existing] = await this.app.db.select().from(mapOverlays).where(eq(mapOverlays.id, input.id));
    if (existing) {
      if (existing.gameId !== gameId) throw new HttpError(409, 'CONFLICT', 'Identifiant déjà utilisé.');
      return toOverlay(existing);
    }
    const all = await this.rows(gameId);
    if (all.length >= OVERLAYS_PER_GAME) throw new HttpError(409, 'CONFLICT', `${OVERLAYS_PER_GAME} images au plus par partie.`);
    const placement = overlayPlacementSchema.parse({ rotation: 0, crop: FULL_CROP, opacity: 0.75, ...input.placement });
    const teamId = await this.checkTeam(gameId, input.visibility, input.teamId);
    const [row] = await this.app.db
      .insert(mapOverlays)
      .values({
        id: input.id,
        gameId,
        name: input.name,
        mime,
        image,
        imageWidth: input.imageWidth,
        imageHeight: input.imageHeight,
        placement: placement as unknown as Record<string, unknown>,
        visibility: input.visibility,
        teamId,
        sortOrder: Math.max(-1, ...all.map((r) => r.sortOrder)) + 1,
      })
      .returning();
    await this.emit(gameId);
    return toOverlay(row!);
  }

  async update(gameId: string, id: string, patch: UpdateOverlay): Promise<MapOverlay> {
    const [row] = await this.app.db.select().from(mapOverlays).where(and(eq(mapOverlays.id, id), eq(mapOverlays.gameId, gameId)));
    if (!row) throw notFound('Image introuvable.');
    const cur = toOverlay(row);
    const placement = overlayPlacementSchema.parse({
      center: patch.center ?? cur.center,
      widthM: patch.widthM ?? cur.widthM,
      rotation: patch.rotation ?? cur.rotation,
      crop: patch.crop ?? cur.crop,
      opacity: patch.opacity ?? cur.opacity,
    });
    const visibility = patch.visibility ?? cur.visibility;
    const teamId = await this.checkTeam(gameId, visibility, patch.teamId !== undefined ? patch.teamId : cur.teamId);
    const [next] = await this.app.db
      .update(mapOverlays)
      .set({
        name: patch.name ?? row.name,
        placement: placement as unknown as Record<string, unknown>,
        visibility,
        teamId,
        sortOrder: patch.order ?? row.sortOrder,
        updatedAt: new Date(),
      })
      .where(eq(mapOverlays.id, id))
      .returning();
    await this.emit(gameId);
    return toOverlay(next!);
  }

  async remove(gameId: string, id: string): Promise<void> {
    const gone = await this.app.db.delete(mapOverlays).where(and(eq(mapOverlays.id, id), eq(mapOverlays.gameId, gameId))).returning({ id: mapOverlays.id });
    if (!gone.length) throw notFound('Image introuvable.');
    await this.emit(gameId);
  }

  /** Images et réglages d'une partie, pour un terrain (D96). */
  async exportAll(gameId: string): Promise<Array<{ name: string; image: string; imageWidth: number; imageHeight: number; placement: OverlayPlacement; visibility: string; teamId: string | null }>> {
    return (await this.rows(gameId)).map((r) => ({
      name: r.name,
      image: r.image.toString('base64'),
      imageWidth: r.imageWidth,
      imageHeight: r.imageHeight,
      placement: r.placement as unknown as OverlayPlacement,
      visibility: r.visibility,
      teamId: r.teamId,
    }));
  }

  /**
   * Chaque room reçoit sa liste : les orgas (et le Marshall) tout, chaque équipe les images
   * communes et les siennes. Rien ne part à une équipe qui ne doit pas voir une image.
   */
  async emit(gameId: string): Promise<void> {
    const io = this.app.io;
    if (!io) return;
    const all = (await this.rows(gameId)).map(toOverlay);
    io.to(rooms.orga(gameId)).emit('overlays:update', { gameId, overlays: all });
    const teamRows = await this.app.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId));
    for (const t of teamRows) {
      io.to(rooms.team(t.id)).except(rooms.orga(gameId)).emit('overlays:update', { gameId, overlays: all.filter((o) => overlayVisibleTo(o, { orga: false, teamId: t.id })) });
    }
  }
}
