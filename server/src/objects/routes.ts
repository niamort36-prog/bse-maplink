import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, createMapObjectSchema, mapObjectSchema, updateMapObjectSchema, type ObjectActor } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import type { Principal } from '../auth/sessions.js';
import { isGameOrga, loadGame } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const objectParams = gameParams.extend({ objectId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Marqueurs et dessins (§4.5, §4.6) — mêmes routes pour l'app et les tiers (§10). */
export const objectRoutes: FastifyPluginAsyncZod = async (app) => {
  /** L'appelant vu par les règles : orga de la partie, ou membre de cette partie. */
  async function actorFor(p: Principal, gameId: string): Promise<{ actor: ObjectActor; accountId: string | null }> {
    if (await isGameOrga(app.db, p, gameId)) return { actor: { kind: 'orga' }, accountId: p.kind === 'account' ? p.accountId : null };
    if (p.kind === 'player' && p.gameId === gameId) {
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
      const { actor } = await actorFor(req.principal!, req.params.gameId);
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
        summary: 'Poser un marqueur ou un dessin (id fourni par le client : renvoi sans doublon)',
        security,
        params: gameParams,
        body: createMapObjectSchema,
        response: { 200: mapObjectSchema, ...errors },
      },
    },
    async (req) => {
      const { gameId } = req.params;
      const { actor } = await actorFor(req.principal!, gameId);
      // Les orgas poseront leurs objets avec les zones (phase 8) : ici, réservé aux membres.
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs pour l\'instant.');
      await assertWritable(gameId);
      return app.objects.create(gameId, actor, req.body);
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
};
