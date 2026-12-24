import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, missionAssignSchema, missionInputSchema, missionPhaseDoneSchema, missionReportInputSchema, missionResolveSchema, missionSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { assertMutable, requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const missionParams = z.object({ gameId: z.uuid(), missionId: z.uuid() });
const phaseParams = missionParams.extend({ phaseId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Missions (D94) : l'orga les prépare, les attribue et les juge ; les destinataires en accusent réception. */
export const missionRoutes: FastifyPluginAsyncZod = async (app) => {
  const orga = async (p: Parameters<typeof requireGameOrga>[1], gameId: string) => assertMutable(await requireGameOrga(app.db, p, gameId));

  app.get(
    '/games/:gameId/missions',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Missions (toutes pour l\'orga, celles reçues pour un joueur)', security, params: gameParams, response: { 200: z.array(missionSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.missions.list(req.params.gameId, actor);
    },
  );

  app.post(
    '/games/:gameId/missions',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Préparer une mission (orga), invisible des joueurs jusqu\'à son attribution', security, params: gameParams, body: missionInputSchema, response: { 201: missionSchema, ...errors } },
    },
    async (req, reply) => {
      await orga(req.principal, req.params.gameId);
      return reply.code(201).send(await app.missions.create(req.params.gameId, req.body));
    },
  );

  app.put(
    '/games/:gameId/missions/:missionId',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Modifier une mission (orga)', security, params: missionParams, body: missionInputSchema, response: { 200: missionSchema, ...errors } },
    },
    async (req) => {
      await orga(req.principal, req.params.gameId);
      return app.missions.update(req.params.gameId, req.params.missionId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/missions/:missionId',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Supprimer une mission (orga)', security, params: missionParams, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      await orga(req.principal, req.params.gameId);
      await app.missions.remove(req.params.gameId, req.params.missionId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/assign',
    {
      preHandler: requireSession,
      schema: {
        tags: ['missions'],
        summary: 'Attribuer une mission à une équipe, son commandement, une unité ou un joueur (orga)',
        security,
        params: missionParams,
        body: missionAssignSchema,
        response: { 200: missionSchema, ...errors },
      },
    },
    async (req) => {
      await orga(req.principal, req.params.gameId);
      return app.missions.assign(req.params.gameId, req.params.missionId, req.body);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/ack',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Accuser réception d\'une mission (destinataire)', security, params: missionParams, response: { 200: missionSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux destinataires.');
      return app.missions.ack(req.params.gameId, req.params.missionId, actor.membershipId);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/phases/:phaseId',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Marquer une phase faite (chef des destinataires ou orga), ou la rouvrir (orga)', security, params: phaseParams, body: missionPhaseDoneSchema, response: { 200: missionSchema, ...errors } },
    },
    async (req) => {
      const { gameId, missionId, phaseId } = req.params;
      const { actor } = await actorFor(app.db, req.principal!, gameId);
      if (actor.kind === 'orga') await orga(req.principal, gameId);
      return app.missions.setPhase(gameId, missionId, phaseId, req.body.done, actor);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/report',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Envoyer un compte rendu à l\'orga (chef des destinataires)', security, params: missionParams, body: missionReportInputSchema, response: { 200: missionSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member') throw new HttpError(403, 'FORBIDDEN', 'Réservé aux destinataires.');
      return app.missions.report(req.params.gameId, req.params.missionId, req.body, actor.membershipId);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/remind',
    {
      preHandler: requireSession,
      schema: { tags: ['missions'], summary: 'Relancer les destinataires qui n\'ont pas accusé réception (orga)', security, params: missionParams, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      await orga(req.principal, req.params.gameId);
      await app.missions.remind(req.params.gameId, req.params.missionId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/missions/:missionId/resolve',
    {
      preHandler: requireSession,
      schema: {
        tags: ['missions'],
        summary: 'Juger une mission : réussie ou échouée, avec des points éventuels pour l\'équipe (orga)',
        security,
        params: missionParams,
        body: missionResolveSchema,
        response: { 200: missionSchema, ...errors },
      },
    },
    async (req) => {
      await orga(req.principal, req.params.gameId);
      return app.missions.resolve(req.params.gameId, req.params.missionId, req.body);
    },
  );
};
