import { and, eq, inArray, lt, notExists, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { acceptInviteResponseSchema, apiErrorSchema, createQuickGameSchema, DEFAULT_RANKS, LEVEL, QUICK_GAME_HOURS } from '@bse/shared';
import { games, memberships, players, ranks, teams } from '../db/schema.js';
import { requireSession } from '../auth/guard.js';
import { createPlayerSession } from '../auth/sessions.js';
import { HttpError, notFound } from '../errors.js';
import { loadProfile } from '../players/profile.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

/*
 * Sortie rapide (D59) : depuis la carte libre, sans compte. Le créateur est
 * commandant d'une partie à une seule équipe et invite par QR comme tout
 * gradé. Personne n'en est orga : ni perks, ni autre équipe, ni zones.
 * Tout est effacé à l'échéance (positions comprises).
 */

/** Délai laissé aux amis pour voir « terminée » avant l'effacement. */
const END_GRACE_MS = 10 * 60 * 1000;

export const quickRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/quick-games',
    {
      // Sans compte : limite par adresse, large (tout un terrain peut partager une IP, mais on crée rarement).
      config: { rateLimit: { max: 20, timeWindow: '1 hour', keyGenerator: (req) => `quick|${req.ip}` } },
      schema: {
        tags: ['invitations'],
        summary: 'Créer une sortie rapide (sans compte) : le créateur devient commandant et peut inviter par QR',
        body: createQuickGameSchema,
        response: { 201: acceptInviteResponseSchema, 429: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const body = req.body;
      const name = body.name?.trim() || `Groupe de ${body.nickname}`;
      const membershipId = await app.db.transaction(async (tx) => {
        const [game] = await tx
          .insert(games)
          .values({ name, status: 'running', kind: 'quick', expiresAt: new Date(Date.now() + QUICK_GAME_HOURS * 3600_000) })
          .returning({ id: games.id });
        const gameId = game!.id;
        await tx.insert(ranks).values(DEFAULT_RANKS.map((r) => ({ gameId, level: r.level, label: r.label })));
        const [team] = await tx.insert(teams).values({ gameId, name, color: '#4DA3FF' }).returning({ id: teams.id });
        const [player] = await tx
          .insert(players)
          .values({ nickname: body.nickname, callsign: body.callsign, individualRole: body.individualRole })
          .returning({ id: players.id });
        const [m] = await tx
          .insert(memberships)
          .values({ gameId, playerId: player!.id, teamId: team!.id, level: LEVEL.commander })
          .returning({ id: memberships.id });
        return m!.id;
      });
      const token = await createPlayerSession(app.db, membershipId);
      return reply.code(201).send({ kind: 'player' as const, token, profile: await loadProfile(app.db, membershipId) });
    },
  );

  app.post(
    '/me/quick-game/end',
    {
      preHandler: requireSession,
      schema: {
        tags: ['joueur'],
        summary: 'Terminer sa sortie rapide (créateur seulement) : tout est effacé quelques minutes après',
        security: [{ bearer: [] }],
        response: { 204: z.null(), 403: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw notFound();
      const [game] = await app.db.select().from(games).where(eq(games.id, p.gameId));
      if (!game || game.kind !== 'quick') throw notFound('Sortie introuvable.');
      if (p.level !== LEVEL.commander) throw new HttpError(403, 'FORBIDDEN', 'Seul le créateur de la sortie peut la terminer.');
      if (game.status !== 'ended') {
        await app.db
          .update(games)
          .set({ status: 'ended', expiresAt: new Date(Date.now() + END_GRACE_MS), updatedAt: new Date() })
          .where(eq(games.id, game.id));
        app.live.gameStatusChanged(game.id, 'ended');
        await logEvent(app, { gameId: game.id, type: 'game_status', payload: { from: game.status, status: 'ended' }, isKeyEvent: true });
      }
      return reply.code(204).send(null);
    },
  );
  // Effacement des sorties échues : games/purge.ts (purgeExpiredGames).
};
