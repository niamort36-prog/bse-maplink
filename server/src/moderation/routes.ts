import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, createReportSchema, reportSchema, resolveReportSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema };

/** Signalements des contenus des joueurs (règle Apple 1.2, D108). */
export const moderationRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/games/:gameId/reports',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['signalements'],
        summary: 'Signaler un message, un élément de la carte ou un joueur à l\'organisation',
        security,
        params: gameParams,
        body: createReportSchema,
        response: { 201: reportSchema, ...errors },
      },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return reply.code(201).send(await app.moderation.report(req.params.gameId, actor, req.body));
    },
  );

  app.get(
    '/games/:gameId/reports',
    {
      preHandler: requireSession,
      schema: { tags: ['signalements'], summary: 'Signalements de la partie (orga)', security, params: gameParams, response: { 200: z.array(reportSchema), ...errors } },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal!, req.params.gameId);
      return app.moderation.list(req.params.gameId);
    },
  );

  app.post(
    '/games/:gameId/reports/:reportId/resolve',
    {
      preHandler: requireSession,
      schema: {
        tags: ['signalements'],
        summary: 'Traiter un signalement : retirer le contenu, retirer le joueur ou classer sans suite (orga)',
        security,
        params: gameParams.extend({ reportId: z.uuid() }),
        body: resolveReportSchema,
        response: { 200: reportSchema, ...errors },
      },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal!, req.params.gameId);
      const accountId = req.principal!.kind === 'account' ? req.principal!.accountId : null;
      return app.moderation.resolve(req.params.gameId, req.params.reportId, req.body.action, accountId);
    },
  );
};
