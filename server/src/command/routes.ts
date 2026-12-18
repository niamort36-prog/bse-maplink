import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, commandAdjustSchema, commandStateSchema } from '@bse/shared';
import { and, eq } from 'drizzle-orm';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { assertMutable, requireGameOrga } from '../access/games.js';
import { teams } from '../db/schema.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/** Économie de perks (D88) : points de commandement des équipes. */
export const commandRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/command',
    {
      preHandler: requireSession,
      schema: {
        tags: ['perks'],
        summary: 'Points de commandement',
        description: 'Prix des perks, solde et derniers mouvements : de son équipe pour un joueur, de toutes pour un orga.',
        security,
        params: gameParams,
        response: { 200: commandStateSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.command.state(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId });
    },
  );

  app.post(
    '/games/:gameId/command/adjust',
    {
      preHandler: requireSession,
      schema: {
        tags: ['perks'],
        summary: 'Ajouter ou retirer des points de commandement à une équipe (orga)',
        security,
        params: gameParams,
        body: commandAdjustSchema,
        response: { 200: commandStateSchema, 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      const [team] = await app.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, req.body.teamId), eq(teams.gameId, game.id)));
      if (!team) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
      await app.command.adjust(game.id, team.id, req.body.delta, req.body.note);
      return app.command.state(game.id, { kind: 'orga' });
    },
  );
};
