import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, rushStateSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/** Mode « Ruée » (D87) : état de la capture, remise à zéro par l'orga. */
export const rushRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/rush-state',
    {
      preHandler: requireSession,
      schema: {
        tags: ['ruee'],
        summary: 'État de la Ruée',
        description: 'Secteurs pris, secteur actif, barre de capture et victoire : le même pour tous les joueurs. Les orgas reçoivent en plus les effectifs de chaque camp dans le secteur actif.',
        security,
        params: gameParams,
        response: { 200: rushStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.rush.state(req.params.gameId, actor.kind === 'orga');
    },
  );

  app.post(
    '/games/:gameId/rush/reset',
    {
      preHandler: requireSession,
      schema: {
        tags: ['ruee'],
        summary: 'Remettre la Ruée à zéro (orga) : secteurs, barre, temps de jeu, victoire',
        security,
        params: gameParams,
        response: { 200: rushStateSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : Ruée figée.');
      return app.rush.reset(game.id);
    },
  );
};
