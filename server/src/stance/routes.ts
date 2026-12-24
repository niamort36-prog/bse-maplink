import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, stanceInputSchema, stanceStateSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';

const security = [{ bearer: [] }];
const params = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Dispositif du groupe (D121) : secteurs de tir ou formation, lancé par le chef. */
export const stanceRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/stance',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Mon dispositif : celui que je commande, et ma place dans celui de mon chef', security, params, response: { 200: stanceStateSchema, 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return actor.kind === 'member' ? app.stances.state(actor.membershipId) : { lead: null, mine: null };
    },
  );

  app.put(
    '/games/:gameId/stance',
    {
      preHandler: requireSession,
      schema: {
        tags: ['orbat'],
        summary: 'Placer mon groupe en secteurs ou en formation (chef de groupe ou d\'équipe de feu)',
        description: 'Chaque homme est prévenu et reçoit sa place. Renvoyer le même dispositif avec un autre `axis` l\'oriente sans changer les places.',
        security,
        params,
        body: stanceInputSchema,
        response: { 200: stanceStateSchema, ...errors },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.stances.start(req.params.gameId, actor, req.body);
    },
  );

  app.delete(
    '/games/:gameId/stance',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Lever le dispositif de mon groupe', security, params, response: { 204: z.null(), 404: apiErrorSchema } },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind === 'member') app.stances.stop(actor.membershipId);
      return reply.code(204).send(null);
    },
  );
};
