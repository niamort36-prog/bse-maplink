import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  acceptInviteResponseSchema,
  apiErrorSchema,
  createMapObjectSchema,
  createQuickGameSchema,
  DEFAULT_RANKS,
  LEVEL,
  loadPlanSchema,
  QUICK_GAME_HOURS,
  SANDBOX_DAYS,
  sandboxBlockedOf,
  sandboxRightsSchema,
} from '@bse/shared';
import { games, memberships, players, ranks, teams } from '../db/schema.js';
import { requireSession } from '../auth/guard.js';
import { createPlayerSession, type Principal } from '../auth/sessions.js';
import { HttpError, notFound } from '../errors.js';
import { loadProfile } from '../players/profile.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

/*
 * Sortie rapide (D59) : depuis la carte libre, sans compte. Le créateur est
 * commandant d'une partie à une seule équipe et invite par QR comme tout
 * gradé. Personne n'en est orga : ni perks, ni autre équipe, ni zones.
 * Tout est effacé à l'échéance (positions comprises).
 *
 * Sandbox (D125) : la même chose pour dessiner un plan, sans positions, avec
 * des options que son créateur peut bloquer.
 */

/** Délai laissé aux amis pour voir « terminée » avant l'effacement. */
const END_GRACE_MS = 10 * 60 * 1000;

/** Une partie à une seule équipe, sans orga, dont l'appelant est commandant. Rend son appartenance. */
async function createGroup(app: FastifyInstance, body: z.output<typeof createQuickGameSchema>, kind: 'quick' | 'sandbox'): Promise<string> {
  const hours = kind === 'quick' ? QUICK_GAME_HOURS : SANDBOX_DAYS * 24;
  const name = body.name?.trim() || `${kind === 'quick' ? 'Groupe' : 'Sandbox'} de ${body.nickname}`;
  return app.db.transaction(async (tx) => {
    const [game] = await tx
      .insert(games)
      .values({ name, status: 'running', kind, expiresAt: new Date(Date.now() + hours * 3600_000) })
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
}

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
      const membershipId = await createGroup(app, req.body, 'quick');
      const token = await createPlayerSession(app.db, membershipId);
      return reply.code(201).send({ kind: 'player' as const, token, profile: await loadProfile(app.db, membershipId) });
    },
  );

  app.post(
    '/sandboxes',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 hour', keyGenerator: (req) => `quick|${req.ip}` } },
      schema: {
        tags: ['invitations'],
        summary: 'Ouvrir un sandbox (sans compte) : une carte à plusieurs pour dessiner un plan, sans positions ni replay',
        body: createQuickGameSchema,
        response: { 201: acceptInviteResponseSchema, 429: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const membershipId = await createGroup(app, req.body, 'sandbox');
      const token = await createPlayerSession(app.db, membershipId);
      return reply.code(201).send({ kind: 'player' as const, token, profile: await loadProfile(app.db, membershipId) });
    },
  );

  /** Le sandbox de l'appelant, encore ouvert ; `host` = celui qui l'a créé. */
  async function sandboxOf(p: Principal) {
    if (p.kind !== 'player') throw notFound();
    const [game] = await app.db.select().from(games).where(and(eq(games.id, p.gameId), eq(games.kind, 'sandbox')));
    if (!game) throw notFound('Sandbox introuvable.');
    if (game.status === 'ended') throw new HttpError(409, 'GAME_ARCHIVED', 'Sandbox fermé : la carte est en lecture seule.');
    return { game, p, host: p.level <= LEVEL.commander };
  }

  app.put(
    '/me/sandbox/rights',
    {
      preHandler: requireSession,
      schema: {
        tags: ['joueur'],
        summary: 'Bloquer des options aux personnes invitées dans son sandbox (créateur seulement)',
        security: [{ bearer: [] }],
        body: sandboxRightsSchema,
        response: { 204: z.null(), 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const { game, host } = await sandboxOf(req.principal!);
      if (!host) throw new HttpError(403, 'FORBIDDEN', 'Seul l\'hôte du sandbox règle les autorisations.');
      const disabledFeatures = [...new Set(req.body.blocked)];
      await app.db.update(games).set({ settings: { ...game.settings, disabledFeatures }, updatedAt: new Date() }).where(eq(games.id, game.id));
      app.io?.to(rooms.game(game.id)).emit('game:features', { disabledFeatures });
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/me/sandbox/plan',
    {
      preHandler: requireSession,
      bodyLimit: 10 * 1024 * 1024,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: {
        tags: ['joueur'],
        summary: 'Charger un plan dans son sandbox : ajouté à la carte, ou à la place de ce qui s\'y trouve (créateur seulement)',
        description: 'Un élément refusé (format, option bloquée) est compté dans `skipped` sans arrêter les autres. Avec `replace`, la carte n\'est vidée que si le plan a donné au moins un élément.',
        security: [{ bearer: [] }],
        body: loadPlanSchema,
        response: { 200: z.object({ created: z.number().int(), skipped: z.number().int() }), 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema },
      },
    },
    async (req) => {
      const { game, p, host } = await sandboxOf(req.principal!);
      if (!host && (req.body.replace || sandboxBlockedOf(game.settings).includes('plans'))) throw new HttpError(403, 'FORBIDDEN', 'L\'hôte du sandbox a bloqué cette option.');
      const actor = { kind: 'member' as const, membershipId: p.membershipId, teamId: p.teamId, unitId: p.unitId, level: p.level };
      const before = req.body.replace ? (await app.objects.list(game.id, actor)).filter((o) => o.shareScope === 'team') : [];
      let created = 0;
      for (const raw of req.body.objects) {
        const parsed = createMapObjectSchema.safeParse({ ...raw, id: randomUUID(), shareScope: 'team', recipientMembershipId: null, teamId: null });
        if (!parsed.success || parsed.data.kind === 'photo') continue;
        const ok = await app.objects.create(game.id, actor, null, parsed.data).then(() => true, (err: unknown) => {
          if (err instanceof HttpError) return false;
          throw err;
        });
        if (ok) created++;
      }
      if (created > 0) for (const o of before) await app.objects.remove(game.id, o.id, actor, null);
      return { created, skipped: req.body.objects.length - created };
    },
  );

  app.post(
    '/me/quick-game/end',
    {
      preHandler: requireSession,
      schema: {
        tags: ['joueur'],
        summary: 'Terminer sa sortie rapide ou son sandbox (créateur seulement) : tout est effacé quelques minutes après',
        security: [{ bearer: [] }],
        response: { 204: z.null(), 403: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw notFound();
      const [game] = await app.db.select().from(games).where(eq(games.id, p.gameId));
      if (!game || game.kind === 'standard') throw notFound('Sortie introuvable.');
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
