import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { and, eq } from 'drizzle-orm';
import { apiErrorSchema, createMapObjectSchema, mapObjectSchema, updateMapObjectSchema, uploadPhotoSchema, type ObjectActor } from '@bse/shared';
import { photos } from '../db/schema.js';
import { requireSession } from '../auth/guard.js';
import type { Principal } from '../auth/sessions.js';
import { isGameOrga, loadGame } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const objectParams = gameParams.extend({ objectId: z.uuid() });
const photoParams = gameParams.extend({ photoId: z.uuid() });
export const asIs = (payload: unknown) => payload as string;

/** Type réel d'une image d'après ses premiers octets ; null si ce n'en est pas une acceptée. */
export function imageMime(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Marqueurs et dessins (§4.5, §4.6) — mêmes routes pour l'app et les tiers (§10). */
export const objectRoutes: FastifyPluginAsyncZod = async (app) => {
  /** L'appelant vu par les règles : orga de la partie, ou membre de cette partie. */
  async function actorFor(p: Principal, gameId: string, opts: { read?: boolean } = {}): Promise<{ actor: ObjectActor; accountId: string | null }> {
    if (await isGameOrga(app.db, p, gameId)) return { actor: { kind: 'orga' }, accountId: p.kind === 'account' ? p.accountId : null };
    if (p.kind === 'player' && p.gameId === gameId) {
      // Marshall (D93) : voit toute la carte, ne dessine qu'en son nom (sans équipe, donc pour lui seul).
      if (p.marshal && opts.read) return { actor: { kind: 'orga' }, accountId: null };
      return { actor: { kind: 'member', membershipId: p.membershipId, teamId: p.teamId, unitId: p.unitId, level: p.level }, accountId: null };
    }
    throw notFound('Partie introuvable.');
  }

  /** Une partie terminée ou archivée est en lecture seule. */
  async function assertWritable(gameId: string) {
    const game = await loadGame(app.db, gameId);
    if (game.status === 'ended' || game.status === 'archived') {
      throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée : la carte est en lecture seule.');
    }
  }

  app.get(
    '/games/:gameId/objects',
    {
      preHandler: requireSession,
      schema: { tags: ['carte'], summary: 'Marqueurs et dessins visibles par l\'appelant', security, params: gameParams, response: { 200: z.array(mapObjectSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(req.principal!, req.params.gameId, { read: true });
      return app.objects.list(req.params.gameId, actor);
    },
  );

  app.post(
    '/games/:gameId/objects',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['carte'],
        summary: 'Poser un marqueur ou un dessin (id fourni par le client : renvoi sans doublon). L\'orga choisit `shareScope` all / team (+ `teamId`) / self pour préparer sa carte.',
        security,
        params: gameParams,
        body: createMapObjectSchema,
        response: { 200: mapObjectSchema, ...errors },
      },
    },
    async (req) => {
      const { gameId } = req.params;
      const { actor, accountId } = await actorFor(req.principal!, gameId);
      await assertWritable(gameId);
      return app.objects.create(gameId, actor, accountId, req.body);
    },
  );

  app.post(
    '/games/:gameId/objects/import',
    {
      preHandler: requireSession,
      bodyLimit: 10 * 1024 * 1024,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['carte'],
        summary: 'Importer des marqueurs et des dessins d\'un coup (orga), par exemple lus dans un KMZ / KML',
        description:
          'Chaque objet suit le format de `POST /objects` (id fourni : un renvoi ne crée pas de doublon). Un objet refusé est compté dans `skipped` sans arrêter les autres. 2000 objets au plus.',
        security,
        params: gameParams,
        body: z.object({ objects: z.array(z.unknown()).max(2000) }),
        response: { 200: z.object({ created: z.number().int(), skipped: z.number().int() }), ...errors },
      },
    },
    async (req) => {
      const { gameId } = req.params;
      const { actor, accountId } = await actorFor(req.principal!, gameId);
      if (actor.kind !== 'orga') throw notFound('Partie introuvable.');
      await assertWritable(gameId);
      let created = 0;
      let skipped = 0;
      for (const raw of req.body.objects) {
        const parsed = createMapObjectSchema.safeParse(raw);
        if (!parsed.success || parsed.data.kind === 'photo') {
          skipped++;
          continue;
        }
        try {
          await app.objects.create(gameId, actor, accountId, parsed.data);
          created++;
        } catch {
          skipped++;
        }
      }
      return { created, skipped };
    },
  );

  app.patch(
    '/games/:gameId/objects/:objectId',
    {
      preHandler: requireSession,
      schema: { tags: ['carte'], summary: 'Modifier, déplacer, recolorer, commenter, repartager', security, params: objectParams, body: updateMapObjectSchema, response: { 200: mapObjectSchema, ...errors } },
    },
    async (req) => {
      const { gameId, objectId } = req.params;
      const { actor, accountId } = await actorFor(req.principal!, gameId);
      await assertWritable(gameId);
      return app.objects.update(gameId, objectId, actor, accountId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/objects/:objectId',
    {
      preHandler: requireSession,
      schema: { tags: ['carte'], summary: 'Supprimer (l\'historique est conservé pour le replay)', security, params: objectParams, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const { gameId, objectId } = req.params;
      const { actor, accountId } = await actorFor(req.principal!, gameId);
      await assertWritable(gameId);
      await app.objects.remove(gameId, objectId, actor, accountId);
      return reply.code(204).send(null);
    },
  );

  /* ---------- Photos (D64) ---------- */

  app.post(
    '/games/:gameId/photos',
    {
      preHandler: requireSession,
      bodyLimit: 6 * 1024 * 1024,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['carte'],
        summary: 'Envoyer une photo (réduite par l\'appareil, avec sa vignette) avant de poser l\'objet `photo` qui la porte',
        security,
        params: gameParams,
        body: uploadPhotoSchema,
        response: { 200: z.object({ id: z.uuid() }), ...errors },
      },
    },
    async (req) => {
      const { gameId } = req.params;
      const { actor, accountId } = await actorFor(req.principal!, gameId);
      await assertWritable(gameId);
      const full = Buffer.from(req.body.full, 'base64');
      const thumb = Buffer.from(req.body.thumb, 'base64');
      const mime = imageMime(full);
      if (!mime || !imageMime(thumb)) throw new HttpError(400, 'VALIDATION', 'Image JPEG, PNG ou WebP attendue.');
      const [existing] = await app.db.select({ gameId: photos.gameId }).from(photos).where(eq(photos.id, req.body.id));
      if (existing) {
        if (existing.gameId !== gameId) throw new HttpError(409, 'CONFLICT', 'Identifiant déjà utilisé.');
        return { id: req.body.id };
      }
      await app.db.insert(photos).values({
        id: req.body.id,
        gameId,
        uploaderMembershipId: actor.kind === 'member' ? actor.membershipId : null,
        uploaderAccountId: accountId,
        mime,
        full,
        thumb,
      });
      return { id: req.body.id };
    },
  );

  app.get(
    '/games/:gameId/photos/:photoId',
    {
      preHandler: requireSession,
      schema: {
        tags: ['carte'],
        summary: 'Image d\'une photo (`size=thumb` pour la vignette), visible de qui voit un objet qui la porte',
        security,
        params: photoParams,
        querystring: z.object({ size: z.enum(['full', 'thumb']).default('full') }),
        response: { 200: z.any(), 404: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const { gameId, photoId } = req.params;
      const { actor } = await actorFor(req.principal!, gameId, { read: true });
      const [row] = await app.db
        .select({ mime: photos.mime, data: req.query.size === 'thumb' ? photos.thumb : photos.full, uploader: photos.uploaderMembershipId })
        .from(photos)
        .where(and(eq(photos.id, photoId), eq(photos.gameId, gameId)));
      const mine = row && actor.kind === 'member' && row.uploader === actor.membershipId;
      const visible = mine || (row && ((await app.objects.canSeePhoto(gameId, photoId, actor)) || (await app.missions.canSeePhoto(gameId, photoId, actor))));
      if (!row || !visible) throw notFound('Photo introuvable.');
      const ext = row.mime.split('/')[1] === 'jpeg' ? 'jpg' : row.mime.split('/')[1];
      return reply
        .header('cache-control', 'private, max-age=86400, immutable')
        .header('content-disposition', `inline; filename="photo-${photoId.slice(0, 8)}.${ext}"`)
        .type(row.mime)
        .serializer(asIs)
        .send(row.data);
    },
  );
};
