import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, messageSchema, orderSchema, sendChannelOrderSchema, sendMessageSchema, sendOrderSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { loadGame } from '../access/games.js';
import { forbidden, HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Chat (§4.8) et ordres (§4.9). */
export const chatRoutes: FastifyPluginAsyncZod = async (app) => {
  async function assertWritable(gameId: string) {
    const game = await loadGame(app.db, gameId);
    if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : lecture seule.');
  }

  app.get(
    '/games/:gameId/messages',
    {
      preHandler: requireSession,
      schema: { tags: ['chat'], summary: 'Derniers messages visibles par l\'appelant (tous canaux)', security, params: gameParams, response: { 200: z.array(messageSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.chat.list(req.params.gameId, actor);
    },
  );

  app.post(
    '/games/:gameId/messages',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: { tags: ['chat'], summary: 'Envoyer un message (id fourni par le client : renvoi sans doublon)', security, params: gameParams, body: sendMessageSchema, response: { 200: messageSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      await assertWritable(req.params.gameId);
      return app.chat.send(req.params.gameId, actor, req.body);
    },
  );

  app.post(
    '/games/:gameId/messages/read',
    {
      preHandler: requireSession,
      schema: { tags: ['chat'], summary: 'Accusés de lecture', security, params: gameParams, body: z.object({ ids: z.array(z.uuid()).max(200) }), response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind === 'member') await app.chat.markRead(req.params.gameId, actor, req.body.ids);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/games/:gameId/orders',
    {
      preHandler: requireSession,
      schema: { tags: ['ordres'], summary: 'Ordres émis ou reçus par l\'appelant (tous pour l\'orga)', security, params: gameParams, response: { 200: z.array(orderSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.chat.listOrders(req.params.gameId, actor);
    },
  );

  app.post(
    '/games/:gameId/orders',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: { tags: ['ordres'], summary: 'Donner un ordre à un nœud de l\'arbre (il descend à toutes les unités en dessous)', security, params: gameParams, body: sendOrderSchema, response: { 200: orderSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      await assertWritable(req.params.gameId);
      return app.chat.sendOrder(req.params.gameId, actor, req.body);
    },
  );

  // Route à part : un ancien serveur ignorerait `channel` et enverrait un ordre privé à toute l'équipe.
  app.post(
    '/games/:gameId/channel-orders',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: { tags: ['ordres'], summary: 'Donner un ordre dans une discussion (à ses subordonnés qui la lisent)', security, params: gameParams, body: sendChannelOrderSchema, response: { 200: orderSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      await assertWritable(req.params.gameId);
      return app.chat.sendChannelOrder(req.params.gameId, actor, req.body);
    },
  );

  app.post(
    '/games/:gameId/orders/:orderId/ack',
    {
      preHandler: requireSession,
      schema: { tags: ['ordres'], summary: 'Accuser réception d\'un ordre', security, params: gameParams.extend({ orderId: z.uuid() }), response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw forbidden('Réservé aux destinataires.');
      await app.chat.ackOrder(req.params.gameId, actor, req.params.orderId);
      return reply.code(204).send(null);
    },
  );
};
