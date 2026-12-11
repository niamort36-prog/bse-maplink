import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  apiErrorSchema,
  canTransition,
  createGameSchema,
  DEFAULT_RANKS,
  gameSchema,
  memberSchema,
  rankSchema,
  ranksInputSchema,
  statusChangeSchema,
  teamInputSchema,
  teamSchema,
  unitInputSchema,
  unitSchema,
  updateGameSchema,
} from '@bse/shared';
import { gameOrgas, games, memberships, players, ranks, teams, units } from '../db/schema.js';
import { requireAccount, requireSession } from '../auth/guard.js';
import { assertMutable, listGamesForAccount, loadGame, requireGameOrga } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';

const gameParams = z.object({ gameId: z.uuid() });
const security = [{ bearer: [] }];

const toTeam = (t: typeof teams.$inferSelect) => ({ id: t.id, gameId: t.gameId, name: t.name, color: t.color, defaultSidc: t.defaultSidc });
const toUnit = (u: typeof units.$inferSelect) => ({
  id: u.id,
  teamId: u.teamId,
  parentId: u.parentId,
  kind: u.kind,
  name: u.name,
  radioFrequency: u.radioFrequency,
});

export const gameRoutes: FastifyPluginAsyncZod = async (app) => {
  /* ---------- Parties (§3.1) ---------- */

  app.get(
    '/games',
    { preHandler: requireAccount, schema: { tags: ['parties'], summary: 'Parties dont je suis orga (toutes pour le super-admin)', security, response: { 200: z.array(gameSchema) } } },
    async (req) => {
      const p = req.principal!;
      if (p.kind !== 'account') return [];
      return listGamesForAccount(app.db, p.accountId, p.role === 'superadmin');
    },
  );

  app.post(
    '/games',
    { preHandler: requireAccount, schema: { tags: ['parties'], summary: 'Créer une partie', security, body: createGameSchema, response: { 201: gameSchema } } },
    async (req, reply) => {
      const p = req.principal!;
      if (p.kind !== 'account') throw notFound();
      const gameId = await app.db.transaction(async (tx) => {
        const [game] = await tx.insert(games).values({ ...req.body, createdBy: p.accountId }).returning({ id: games.id });
        await tx.insert(gameOrgas).values({ gameId: game!.id, accountId: p.accountId });
        await tx.insert(ranks).values(DEFAULT_RANKS.map((r) => ({ gameId: game!.id, level: r.level, label: r.label })));
        return game!.id;
      });
      return reply.code(201).send(await loadGame(app.db, gameId));
    },
  );

  app.get(
    '/games/:gameId',
    { preHandler: requireAccount, schema: { tags: ['parties'], summary: 'Détail d\'une partie', security, params: gameParams, response: { 200: gameSchema, 404: apiErrorSchema } } },
    async (req) => requireGameOrga(app.db, req.principal, req.params.gameId),
  );

  app.patch(
    '/games/:gameId',
    {
      preHandler: requireAccount,
      schema: { tags: ['parties'], summary: 'Modifier une partie', security, params: gameParams, body: updateGameSchema, response: { 200: gameSchema } },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      const { startsAt, endsAt, aggregationZoom, quickMessages, ...rest } = req.body;
      const patch: Partial<typeof games.$inferInsert> = { ...rest, updatedAt: new Date() };
      const settings = { ...(aggregationZoom !== undefined ? { aggregationZoom } : {}), ...(quickMessages !== undefined ? { quickMessages } : {}) };
      if (Object.keys(settings).length > 0) {
        patch.settings = sql`${games.settings} || ${JSON.stringify(settings)}::jsonb` as unknown as Record<string, unknown>;
      }
      if (startsAt !== undefined) patch.startsAt = startsAt ? new Date(startsAt) : null;
      if (endsAt !== undefined) patch.endsAt = endsAt ? new Date(endsAt) : null;
      await app.db.update(games).set(patch).where(eq(games.id, game.id));
      return loadGame(app.db, game.id);
    },
  );

  app.post(
    '/games/:gameId/status',
    {
      preHandler: requireAccount,
      schema: { tags: ['parties'], summary: 'Changer le statut (brouillon → ouverte → en cours…)', security, params: gameParams, body: statusChangeSchema, response: { 200: gameSchema, 409: apiErrorSchema } },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const to = req.body.status;
      if (!canTransition(game.status, to)) {
        throw new HttpError(409, 'BAD_TRANSITION', `Impossible de passer de « ${game.status} » à « ${to} ».`);
      }
      await app.db.update(games).set({ status: to, updatedAt: new Date() }).where(eq(games.id, game.id));
      app.live.gameStatusChanged(game.id, to);
      return loadGame(app.db, game.id);
    },
  );

  /* ---------- Équipes (§3.2) ---------- */

  app.get(
    '/games/:gameId/teams',
    { preHandler: requireAccount, schema: { tags: ['équipes'], summary: 'Équipes de la partie', security, params: gameParams, response: { 200: z.array(teamSchema) } } },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      const rows = await app.db.select().from(teams).where(eq(teams.gameId, req.params.gameId)).orderBy(asc(teams.createdAt));
      return rows.map(toTeam);
    },
  );

  app.post(
    '/games/:gameId/teams',
    { preHandler: requireAccount, schema: { tags: ['équipes'], summary: 'Créer une équipe', security, params: gameParams, body: teamInputSchema, response: { 201: teamSchema } } },
    async (req, reply) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const [team] = await app.db.insert(teams).values({ ...req.body, gameId: req.params.gameId }).returning();
      return reply.code(201).send(toTeam(team!));
    },
  );

  const teamParams = gameParams.extend({ teamId: z.uuid() });

  app.patch(
    '/games/:gameId/teams/:teamId',
    { preHandler: requireAccount, schema: { tags: ['équipes'], summary: 'Modifier une équipe', security, params: teamParams, body: teamInputSchema.partial(), response: { 200: teamSchema } } },
    async (req) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const [team] = await app.db
        .update(teams)
        .set(req.body)
        .where(and(eq(teams.id, req.params.teamId), eq(teams.gameId, req.params.gameId)))
        .returning();
      if (!team) throw notFound('Équipe introuvable.');
      return toTeam(team);
    },
  );

  app.delete(
    '/games/:gameId/teams/:teamId',
    { preHandler: requireAccount, schema: { tags: ['équipes'], summary: 'Supprimer une équipe', security, params: teamParams, response: { 204: z.null() } } },
    async (req, reply) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const deleted = await app.db
        .delete(teams)
        .where(and(eq(teams.id, req.params.teamId), eq(teams.gameId, req.params.gameId)))
        .returning({ id: teams.id });
      if (deleted.length === 0) throw notFound('Équipe introuvable.');
      return reply.code(204).send(null);
    },
  );

  /* ---------- Grades configurables (§2) ---------- */

  app.get(
    '/games/:gameId/ranks',
    { preHandler: requireSession, schema: { tags: ['grades'], summary: 'Libellés des grades de la partie', security, params: gameParams, response: { 200: z.array(rankSchema) } } },
    async (req) => {
      const p = req.principal!;
      if (p.kind === 'player') {
        if (p.gameId !== req.params.gameId) throw notFound('Partie introuvable.');
      } else {
        await requireGameOrga(app.db, p, req.params.gameId);
      }
      return app.db.select({ level: ranks.level, label: ranks.label }).from(ranks).where(eq(ranks.gameId, req.params.gameId)).orderBy(asc(ranks.level));
    },
  );

  app.put(
    '/games/:gameId/ranks',
    { preHandler: requireAccount, schema: { tags: ['grades'], summary: 'Renommer les grades', security, params: gameParams, body: ranksInputSchema, response: { 200: z.array(rankSchema) } } },
    async (req) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      for (const r of req.body) {
        await app.db
          .insert(ranks)
          .values({ gameId: req.params.gameId, level: r.level, label: r.label })
          .onConflictDoUpdate({ target: [ranks.gameId, ranks.level], set: { label: r.label } });
      }
      return app.db.select({ level: ranks.level, label: ranks.label }).from(ranks).where(eq(ranks.gameId, req.params.gameId)).orderBy(asc(ranks.level));
    },
  );

  /* ---------- Unités (base de l'ORBAT, complété en phase 6) ---------- */

  app.get(
    '/games/:gameId/units',
    { preHandler: requireSession, schema: { tags: ['unités'], summary: 'Unités visibles (toutes pour l\'orga, celles de mon équipe pour un joueur)', security, params: gameParams, response: { 200: z.array(unitSchema) } } },
    async (req) => {
      const p = req.principal!;
      if (p.kind === 'player') {
        if (p.gameId !== req.params.gameId || !p.teamId) return [];
        const rows = await app.db.select().from(units).where(eq(units.teamId, p.teamId)).orderBy(asc(units.createdAt));
        return rows.map(toUnit);
      }
      await requireGameOrga(app.db, p, req.params.gameId);
      const rows = await app.db.select().from(units).where(eq(units.gameId, req.params.gameId)).orderBy(asc(units.createdAt));
      return rows.map(toUnit);
    },
  );

  app.post(
    '/games/:gameId/units',
    { preHandler: requireAccount, schema: { tags: ['unités'], summary: 'Créer une unité', security, params: gameParams, body: unitInputSchema, response: { 201: unitSchema } } },
    async (req, reply) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const [team] = await app.db
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.id, req.body.teamId), eq(teams.gameId, req.params.gameId)));
      if (!team) throw notFound('Équipe introuvable.');
      if (req.body.parentId) {
        const [parent] = await app.db.select({ teamId: units.teamId }).from(units).where(eq(units.id, req.body.parentId));
        if (parent?.teamId !== req.body.teamId) throw new HttpError(400, 'VALIDATION', "L'unité parente doit appartenir à la même équipe.");
      }
      const [unit] = await app.db.insert(units).values({ ...req.body, gameId: req.params.gameId }).returning();
      return reply.code(201).send(toUnit(unit!));
    },
  );

  app.delete(
    '/games/:gameId/units/:unitId',
    { preHandler: requireAccount, schema: { tags: ['unités'], summary: 'Supprimer une unité', security, params: gameParams.extend({ unitId: z.uuid() }), response: { 204: z.null() } } },
    async (req, reply) => {
      assertMutable(await requireGameOrga(app.db, req.principal, req.params.gameId));
      const deleted = await app.db
        .delete(units)
        .where(and(eq(units.id, req.params.unitId), eq(units.gameId, req.params.gameId)))
        .returning({ id: units.id });
      if (deleted.length === 0) throw notFound('Unité introuvable.');
      return reply.code(204).send(null);
    },
  );

  /* ---------- Membres ---------- */

  app.get(
    '/games/:gameId/members',
    { preHandler: requireAccount, schema: { tags: ['membres'], summary: 'Joueurs inscrits', security, params: gameParams, response: { 200: z.array(memberSchema) } } },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      const rows = await app.db
        .select({
          membershipId: memberships.id,
          nickname: players.nickname,
          callsign: players.callsign,
          individualRole: players.individualRole,
          level: memberships.level,
          teamId: memberships.teamId,
          unitId: memberships.unitId,
          status: memberships.status,
          joinedAt: memberships.joinedAt,
        })
        .from(memberships)
        .innerJoin(players, eq(players.id, memberships.playerId))
        .where(and(eq(memberships.gameId, req.params.gameId), isNull(memberships.removedAt)))
        .orderBy(asc(memberships.level), asc(players.nickname));
      return rows.map((r) => ({ ...r, joinedAt: r.joinedAt.toISOString() }));
    },
  );
};
