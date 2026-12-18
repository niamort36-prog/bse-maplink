import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, createOverlaySchema, overlayListSchema, overlaySchema, updateOverlaySchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { assertMutable, requireGameOrga } from '../access/games.js';
import { asIs } from '../objects/routes.js';
import type { OverlayViewer } from './service.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const overlayParams = gameParams.extend({ overlayId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };
const tags = ['images'];

/** Images superposées à la carte (D100) : posées et réglées par l'orga, vues selon leur visibilité. */
export const overlayRoutes: FastifyPluginAsyncZod = async (app) => {
  const viewerOf = async (principal: Parameters<typeof actorFor>[1], gameId: string): Promise<OverlayViewer> => {
    const { actor } = await actorFor(app.db, principal, gameId, { read: true });
    return actor.kind === 'orga' ? { orga: true } : { orga: false, teamId: actor.teamId };
  };

  app.get(
    '/games/:gameId/overlays',
    {
      preHandler: requireSession,
      schema: {
        tags,
        summary: 'Images superposées visibles de l\'appelant (sans l\'image elle-même)',
        description:
          'Placement : centre, largeur au sol en mètres et rotation horaire de la partie visible (recadrée) ; les coins se calculent avec `overlayCorners` de `@bse/shared`. En direct : `overlays:update`.',
        security,
        params: gameParams,
        response: { 200: overlayListSchema, 404: apiErrorSchema },
      },
    },
    async (req) => ({ overlays: await app.overlays.list(req.params.gameId, await viewerOf(req.principal!, req.params.gameId)) }),
  );

  app.get(
    '/games/:gameId/overlays/:overlayId/image',
    {
      preHandler: requireSession,
      schema: { tags, summary: 'Image d\'une image superposée (telle qu\'envoyée, non recadrée)', security, params: overlayParams, response: { 200: z.any(), 404: apiErrorSchema } },
    },
    async (req, reply) => {
      const { gameId, overlayId } = req.params;
      const img = await app.overlays.image(gameId, overlayId, await viewerOf(req.principal!, gameId));
      // L'image ne change jamais (seuls ses réglages changent) : gardée par l'appareil.
      return reply.header('cache-control', 'private, max-age=31536000, immutable').type(img.mime).serializer(asIs).send(img.data);
    },
  );

  app.post(
    '/games/:gameId/overlays',
    {
      preHandler: requireSession,
      bodyLimit: 7 * 1024 * 1024,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags,
        summary: 'Importer une image à superposer (orga) : JPEG, PNG ou WebP en base64, 4 Mo et 4096 px au plus',
        security,
        params: gameParams,
        body: createOverlaySchema,
        response: { 201: overlaySchema, ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      return reply.code(201).send(await app.overlays.create(game.id, req.body));
    },
  );

  app.patch(
    '/games/:gameId/overlays/:overlayId',
    {
      preHandler: requireSession,
      schema: {
        tags,
        summary: 'Régler une image superposée (orga) : nom, placement, recadrage, opacité, visibilité, ordre',
        security,
        params: overlayParams,
        body: updateOverlaySchema,
        response: { 200: overlaySchema, ...errors },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      return app.overlays.update(game.id, req.params.overlayId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/overlays/:overlayId',
    { preHandler: requireSession, schema: { tags, summary: 'Retirer une image superposée (orga)', security, params: overlayParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      await app.overlays.remove(game.id, req.params.overlayId);
      return reply.code(204).send(null);
    },
  );
};
