import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { activatePerkSchema, apiErrorSchema, perkActivationSchema, perkGrantInputSchema, perkGrantSchema, perkIdSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Perks (§5) : dotations par l'orga, lancement par les joueurs autorisés, perks en cours. */
export const perkRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/perks',
    {
      preHandler: requireSession,
      schema: {
        tags: ['perks'],
        summary: 'Dotations et perks en cours visibles par l\'appelant',
        description: 'Un joueur ne voit que les dotations de son équipe, et les perks dont son équipe voit l\'icône. `mapJammedUntil` : fin du brouillage de sa carte par un brouilleur adverse (null sinon).',
        security,
        params: gameParams,
        response: { 200: z.object({ grants: z.array(perkGrantSchema), activations: z.array(perkActivationSchema), mapJammedUntil: z.string().nullable() }), 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      const viewer = actor.kind === 'orga' ? actor : { kind: 'member' as const, teamId: actor.teamId };
      return {
        grants: await app.perks.grants(req.params.gameId, viewer),
        activations: await app.perks.activations(req.params.gameId, viewer),
        mapJammedUntil: actor.kind === 'member' ? app.perks.mapJammedUntil(actor.membershipId) : null,
      };
    },
  );

  app.put(
    '/games/:gameId/teams/:teamId/perks/:perkId',
    {
      preHandler: requireSession,
      schema: {
        tags: ['perks'],
        summary: 'Accorder ou régler un perk pour une équipe (orga)',
        security,
        params: gameParams.extend({ teamId: z.uuid(), perkId: perkIdSchema }),
        body: perkGrantInputSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status === 'ended' || game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée.');
      await app.perks.putGrant(req.params.gameId, req.params.teamId, req.params.perkId, req.body);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/games/:gameId/teams/:teamId/perks/:perkId',
    {
      preHandler: requireSession,
      schema: { tags: ['perks'], summary: 'Retirer un perk à une équipe (orga)', security, params: gameParams.extend({ teamId: z.uuid(), perkId: perkIdSchema }), response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      await app.perks.deleteGrant(req.params.gameId, req.params.teamId, req.params.perkId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/perks/:perkId/activate',
    {
      preHandler: requireSession,
      schema: {
        tags: ['perks'],
        summary: 'Lancer un perk sur un point (joueur autorisé)',
        description: 'Vérifié par le serveur : partie en cours, perk accordé à l\'équipe, grade autorisé, quota, cooldown.',
        security,
        params: gameParams.extend({ perkId: perkIdSchema }),
        body: activatePerkSchema,
        response: { 201: perkActivationSchema, ...errors },
      },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs.');
      return reply.code(201).send(await app.perks.activate(req.params.gameId, actor, req.params.perkId, req.body.center, Date.now(), req.body.flagId));
    },
  );

  app.delete(
    '/games/:gameId/perks/activations/:activationId',
    {
      preHandler: requireSession,
      schema: { tags: ['perks'], summary: 'Arrêter un perk en cours (orga)', security, params: gameParams.extend({ activationId: z.uuid() }), response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      await app.perks.cancel(req.params.gameId, req.params.activationId);
      return reply.code(204).send(null);
    },
  );
};
