import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, memberPatchSchema, memberPlacementSchema, unitInputSchema, unitPatchSchema, unitSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { loadGame } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/**
 * ORBAT (§4.9) : l'orga et la chaîne de commandement éditent l'arbre par les
 * mêmes routes ; les droits viennent des règles pures de shared/orbat.ts.
 */
export const orbatRoutes: FastifyPluginAsyncZod = async (app) => {
  async function writableActor(principal: Parameters<typeof actorFor>[1], gameId: string) {
    const { actor } = await actorFor(app.db, principal, gameId);
    const game = await loadGame(app.db, gameId);
    if (game.status === 'archived' || game.status === 'ended') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée : ORBAT figé.');
    return actor;
  }

  app.get(
    '/games/:gameId/units',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Unités visibles (toutes pour l\'orga, celles de mon équipe pour un joueur)', security, params: gameParams, response: { 200: z.array(unitSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      if (actor.kind === 'orga') return app.orbat.gameUnits(req.params.gameId);
      return actor.teamId ? app.orbat.teamUnits(actor.teamId) : [];
    },
  );

  app.post(
    '/games/:gameId/units',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Créer une unité (orga, commandant ; capitaine et chef de groupe sous leur unité)', security, params: gameParams, body: unitInputSchema, response: { 201: unitSchema, ...errors } },
    },
    async (req, reply) => {
      const actor = await writableActor(req.principal!, req.params.gameId);
      if (actor.kind === 'member' && req.body.teamId !== actor.teamId) throw new HttpError(404, 'NOT_FOUND', 'Équipe introuvable.');
      return reply.code(201).send(await app.orbat.create(req.params.gameId, actor, req.body));
    },
  );

  app.patch(
    '/games/:gameId/units/:unitId',
    {
      preHandler: requireSession,
      schema: {
        tags: ['orbat'],
        summary: 'Modifier une unité : nom, type, rattachement, fréquence, symbole, couleur, chef',
        description: 'Nommer un chef lui donne le grade de la fonction (capitaine pour une section, chef de groupe sinon) ; l\'ancien chef redevient joueur s\'il n\'avait que ce grade.',
        security,
        params: gameParams.extend({ unitId: z.uuid() }),
        body: unitPatchSchema,
        response: { 200: unitSchema, ...errors },
      },
    },
    async (req) => {
      const actor = await writableActor(req.principal!, req.params.gameId);
      return app.orbat.patch(req.params.gameId, actor, req.params.unitId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/units/:unitId',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Supprimer une unité (ses sous-unités remontent, ses joueurs restent sans unité)', security, params: gameParams.extend({ unitId: z.uuid() }), response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const actor = await writableActor(req.principal!, req.params.gameId);
      await app.orbat.remove(req.params.gameId, actor, req.params.unitId);
      return reply.code(204).send(null);
    },
  );

  app.put(
    '/games/:gameId/members/:membershipId/unit',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Placer un joueur dans une unité (null = sans unité)', security, params: gameParams.extend({ membershipId: z.uuid() }), body: memberPlacementSchema, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const actor = await writableActor(req.principal!, req.params.gameId);
      await app.orbat.placeMember(req.params.gameId, actor, req.params.membershipId, req.body.unitId);
      return reply.code(204).send(null);
    },
  );

  app.patch(
    '/games/:gameId/members/:membershipId',
    {
      preHandler: requireSession,
      schema: { tags: ['orbat'], summary: 'Changer la fonction (et donc le symbole) d\'un joueur sous mes ordres', security, params: gameParams.extend({ membershipId: z.uuid() }), body: memberPatchSchema, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const actor = await writableActor(req.principal!, req.params.gameId);
      await app.orbat.setRole(req.params.gameId, actor, req.params.membershipId, req.body.individualRole);
      return reply.code(204).send(null);
    },
  );
};
