import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, escortStateSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/** Mode « escorte » (D77) : état vu par l'appelant, remise à zéro par l'orga. */
export const escortRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/escort-state',
    {
      preHandler: requireSession,
      schema: {
        tags: ['escorte'],
        summary: 'État de l\'escorte',
        description: "Étapes, avancement et victoire. L'équipe qui escorte et les orgas voient tout (escorté, temps passé dans chaque zone) ; les adversaires seulement les étapes faites qui leur sont annoncées.",
        security,
        params: gameParams,
        response: { 200: escortStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.escort.state(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId });
    },
  );

  app.post(
    '/games/:gameId/escort/reset',
    {
      preHandler: requireSession,
      schema: {
        tags: ['escorte'],
        summary: 'Remettre l\'escorte à zéro (orga) : avancement, temps de jeu, victoire',
        security,
        params: gameParams,
        response: { 200: escortStateSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : escorte figée.');
      return app.escort.reset(game.id);
    },
  );
};
