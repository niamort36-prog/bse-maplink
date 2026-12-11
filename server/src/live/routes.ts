import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, liveSnapshotSchema, playerStatusSchema, positionBacklogSchema, positionInputSchema } from '@bse/shared';
import { requireAccount, requireSession } from '../auth/guard.js';
import { isGameOrga, requireGameOrga } from '../access/games.js';
import { memberships, sessions } from '../db/schema.js';
import { logEvent } from './journal.js';
import { forbidden, notFound } from '../errors.js';
import type { Principal } from '../auth/sessions.js';
import { rooms } from './rooms.js';
import { buildSnapshot } from './snapshot.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/** Pendant REST du temps réel : mêmes règles, pour l'app au chargement et pour les tiers (§10). */
export const liveRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/live',
    {
      preHandler: requireSession,
      schema: {
        tags: ['temps réel'],
        summary: 'Situation courante, filtrée selon l\'appelant (orga : tout ; joueur : son équipe)',
        security,
        params: gameParams,
        response: { 200: liveSnapshotSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const p = req.principal!;
      const { gameId } = req.params;
      if (await isGameOrga(app.db, p, gameId)) return buildSnapshot(app.db, app.live.presence, gameId, { kind: 'orga' });
      if (p.kind !== 'player' || p.gameId !== gameId) throw notFound('Partie introuvable.');
      return buildSnapshot(app.db, app.live.presence, gameId, { kind: 'player', teamId: p.teamId, membershipId: p.membershipId });
    },
  );

  const sender = (p: Principal) => {
    if (p.kind !== 'player') throw forbidden('Réservé aux joueurs.');
    return { membershipId: p.membershipId, gameId: p.gameId, teamId: p.teamId };
  };

  app.post(
    '/me/position',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
      schema: {
        tags: ['temps réel'],
        summary: 'Envoyer sa position (équivalent REST de l\'événement « position »)',
        security,
        body: positionInputSchema,
        response: { 200: z.object({ accepted: z.boolean() }), 409: apiErrorSchema, 422: apiErrorSchema },
      },
    },
    async (req) => ({ accepted: await app.live.recordPosition(sender(req.principal!), req.body) }),
  );

  app.post(
    '/me/position/backlog',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['temps réel'],
        summary: 'Verser la trace gardée pendant une coupure (équivalent REST de « position:backlog »)',
        description: 'Points datés (ms, horloge serveur estimée). Seuls ceux de la coupure, sans saut invraisemblable, vont à l\'historique du replay ; rien n\'est diffusé.',
        security,
        body: positionBacklogSchema,
        response: { 200: z.object({ accepted: z.number().int() }) },
      },
    },
    async (req) => ({ accepted: await app.live.recordBacklog(sender(req.principal!), req.body) }),
  );

  app.post(
    '/me/status',
    {
      preHandler: requireSession,
      schema: { tags: ['temps réel'], summary: 'Changer son statut (vivant, touché, médic demandé, hors jeu)', security, body: z.object({ status: playerStatusSchema }), response: { 204: z.null() } },
    },
    async (req, reply) => {
      await app.live.setStatus(sender(req.principal!), req.body.status);
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/games/:gameId/members/:membershipId',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['membres'],
        summary: 'Retirer un joueur (§3.7) : sessions révoquées, historique conservé',
        security,
        params: gameParams.extend({ membershipId: z.uuid() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { gameId, membershipId } = req.params;
      await requireGameOrga(app.db, req.principal, gameId);
      const [m] = await app.db
        .update(memberships)
        .set({ removedAt: new Date() })
        .where(and(eq(memberships.id, membershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)))
        .returning({ teamId: memberships.teamId });
      if (!m) throw notFound('Joueur introuvable.');
      await app.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.membershipId, membershipId));
      await logEvent(app, { gameId, type: 'player_removed', payload: { membershipId } });
      app.live.forget(membershipId);
      app.io.to(rooms.orga(gameId)).to(m.teamId ? rooms.team(m.teamId) : rooms.player(membershipId)).emit('member:removed', { membershipId });
      app.io.in(rooms.player(membershipId)).disconnectSockets(true);
      return reply.code(204).send(null);
    },
  );
};
