import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, createdWebhookSchema, webhookInputSchema, webhookPatchSchema, webhookSchema } from '@bse/shared';
import { requireSession } from '../../auth/guard.js';
import { assertMutable, requireGameOrga } from '../../access/games.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const hookParams = gameParams.extend({ webhookId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Webhooks sortants d'une partie (§10), réglés par ses orgas. */
export const webhookRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/webhooks',
    { preHandler: requireSession, schema: { tags: ['webhooks'], summary: 'Lister les webhooks de la partie (orga)', security, params: gameParams, response: { 200: z.array(webhookSchema), ...errors } } },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.webhooks.list(req.params.gameId);
    },
  );

  app.post(
    '/games/:gameId/webhooks',
    {
      preHandler: requireSession,
      schema: {
        tags: ['webhooks'],
        summary: 'Créer un webhook (orga)',
        description: 'HTTPS obligatoire, adresses internes refusées. Le secret de signature n\'est renvoyé qu\'ici, une fois.',
        security,
        params: gameParams,
        body: webhookInputSchema,
        response: { 201: createdWebhookSchema, ...errors },
      },
    },
    async (req, reply) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const p = req.principal!;
      return reply.code(201).send(await app.webhooks.create(req.params.gameId, p.kind === 'account' ? p.accountId : null, req.body));
    },
  );

  app.patch(
    '/games/:gameId/webhooks/:webhookId',
    { preHandler: requireSession, schema: { tags: ['webhooks'], summary: 'Modifier un webhook (orga) ; le réactiver remet ses échecs à zéro', security, params: hookParams, body: webhookPatchSchema, response: { 200: webhookSchema, ...errors } } },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.webhooks.update(req.params.gameId, req.params.webhookId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/webhooks/:webhookId',
    { preHandler: requireSession, schema: { tags: ['webhooks'], summary: 'Supprimer un webhook (orga)', security, params: hookParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      await app.webhooks.remove(req.params.gameId, req.params.webhookId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/webhooks/:webhookId/ping',
    {
      preHandler: requireSession,
      schema: {
        tags: ['webhooks'],
        summary: 'Envoyer un événement d\'essai « ping »',
        security,
        params: hookParams,
        response: { 200: z.object({ status: z.number().int().nullable(), error: z.string().nullable() }), ...errors },
      },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.webhooks.ping(req.params.gameId, req.params.webhookId);
    },
  );
};
