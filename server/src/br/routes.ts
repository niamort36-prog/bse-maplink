import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, brReviveSchema, brStateSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const responses = { 200: brStateSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Mode « Battle Royale » (D99) : état, arbitrage et remise à zéro par l'orga. */
export const brRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/br-state',
    {
      preHandler: requireSession,
      schema: {
        tags: ['battle-royale'],
        summary: 'État du Battle Royale',
        description:
          'Règles, graine et temps de jeu (la zone se recalcule avec les fonctions de `@bse/shared`), camps et joueurs encore en jeu, vainqueur. Un joueur reçoit en plus son propre état (`me` : éliminé, ou hors zone jusqu\'à quand) ; les orgas, la liste des participants (`members`).',
        security,
        params: gameParams,
        response: { 200: brStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.br.state(req.params.gameId, actor.kind === 'orga' ? { orga: true } : { orga: false, membershipId: actor.membershipId });
    },
  );

  const orgaAction = (path: string, summary: string, run: (gameId: string, membershipId: string) => Promise<unknown>) =>
    app.post(
      path,
      {
        preHandler: requireSession,
        schema: { tags: ['battle-royale'], summary, security, params: gameParams, body: brReviveSchema, response: responses },
      },
      async (req) => {
        const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
        if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : Battle Royale figé.');
        return run(game.id, req.body.membershipId) as never;
      },
    );
  orgaAction('/games/:gameId/br/eliminate', 'Éliminer un joueur (orga)', (g, m) => app.br.eliminateByOrga(g, m));
  orgaAction('/games/:gameId/br/revive', 'Remettre un joueur éliminé en jeu (orga)', (g, m) => app.br.revive(g, m));

  app.post(
    '/games/:gameId/br/reset',
    {
      preHandler: requireSession,
      schema: { tags: ['battle-royale'], summary: 'Remettre le Battle Royale à zéro (orga) : nouvelle zone, éliminés remis en jeu, plus de vainqueur', security, params: gameParams, response: responses },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie archivée : Battle Royale figé.');
      return app.br.reset(game.id);
    },
  );
};
