import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, mortarStateSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/** Connecteur BravoSierraMortar (D79) : état vu par l'appelant, lecture immédiate pour l'orga. */
export const mortarRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/mortars',
    {
      preHandler: requireSession,
      schema: {
        tags: ['mortier'],
        summary: 'Mortiers et tirs BravoSierraMortar',
        description: "Le mortier de son équipe, ses tirs en vol (trajectoire), et les impacts des dix dernières minutes de tous (sans départ ni tireur pour les tirs adverses). Les orgas voient tout, et l'état de la liaison.",
        security,
        params: gameParams,
        response: { 200: mortarStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.mortars.state(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId });
    },
  );

  app.post(
    '/games/:gameId/mortar-link/sync',
    {
      preHandler: requireSession,
      schema: {
        tags: ['mortier'],
        summary: 'Lire la session BravoSierraMortar tout de suite (orga) : vérifie la liaison',
        security,
        params: gameParams,
        response: { 200: mortarStateSchema, 403: apiErrorSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      app.mortars.linkChanged(game.id);
      await app.mortars.tick();
      return app.mortars.state(game.id, { kind: 'orga' });
    },
  );
};
