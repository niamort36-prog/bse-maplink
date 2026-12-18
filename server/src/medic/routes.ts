import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, medicAccessSchema, medicCodeSchema, medicDrawSchema, medicGameSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { assertMutable, loadGame, requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 502: apiErrorSchema };

/** Connecteur BSE Médical (D103) : partie à rattacher (orga), bouton du joueur, tirages. */
export const medicRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/medic-link/game',
    {
      preHandler: requireSession,
      schema: {
        tags: ['medical'],
        summary: 'Lire une partie BSE Médical et ses équipes (orga)',
        description: 'Sert au rattachement des équipes BSE Médical aux équipes de la partie (réglage `medicLink` de la partie).',
        security,
        params: gameParams,
        querystring: z.object({ code: medicCodeSchema }),
        response: { 200: medicGameSchema, ...errors },
      },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.medic.readGame(req.query.code);
    },
  );

  app.get(
    '/games/:gameId/medic',
    {
      preHandler: requireSession,
      schema: {
        tags: ['medical'],
        summary: 'Accès à BSE Médical (bouton médical)',
        description: "Activé pour un joueur seulement si son équipe est rattachée à une équipe BSE Médical ; donne l'adresse de BSE Médical, le code de la partie et l'équipe à rejoindre.",
        security,
        params: gameParams,
        response: { 200: medicAccessSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.medic.access(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId, membershipId: actor.membershipId });
    },
  );

  app.post(
    '/games/:gameId/medic/treating',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
      schema: {
        tags: ['medical'],
        summary: 'Soin en cours dans BSE Médical (joueur)',
        description: "Si l'orga l'a choisi (`medicLink.showWhileTreating`), une croix s'affiche sur le symbole du joueur, pour ceux qui le voient déjà, de son départ vers BSE Médical (`active: true`) à son retour (`active: false`), dix minutes au plus.",
        security,
        params: gameParams,
        body: z.object({ active: z.boolean() }),
        response: { 204: z.null(), ...errors },
      },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs.');
      await app.medic.setTreating(req.params.gameId, actor.membershipId, actor.teamId, req.body.active);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/medic/draws',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: {
        tags: ['medical'],
        summary: 'Rapporter une carte tirée dans BSE Médical (joueur)',
        description: "Journalisé (`medic_draw`) avec l'heure du serveur, le nom, l'équipe et la dernière position connue du joueur. Un même `id` n'est journalisé qu'une fois.",
        security,
        params: gameParams,
        body: medicDrawSchema,
        response: { 200: z.object({ recorded: z.boolean() }), ...errors },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs.');
      assertMutable(await loadGame(app.db, req.params.gameId));
      return app.medic.recordDraw(req.params.gameId, actor.membershipId, req.body);
    },
  );
};
