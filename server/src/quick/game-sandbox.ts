import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  acceptInviteResponseSchema,
  apiErrorSchema,
  createGameSandboxSchema,
  gameSandboxSchema,
  inviteToSandboxSchema,
  LEVEL,
  SANDBOX_DAYS,
  sandboxAllowedIn,
} from '@bse/shared';
import { games, memberships, players, teams } from '../db/schema.js';
import { requireSession } from '../auth/guard.js';
import { createPlayerSession, type Principal } from '../auth/sessions.js';
import { forbidden, HttpError, notFound } from '../errors.js';
import { loadLiveMember } from '../live/snapshot.js';
import { rooms, soloGames } from '../live/rooms.js';
import { loadProfile } from '../players/profile.js';
import { createGroup } from './create.js';

/*
 * Sandbox d'une partie (D126) : ouvert depuis le menu du joueur pour préparer
 * la partie avec des membres de son équipe. Le même joueur a une appartenance
 * dans la partie et une dans le sandbox ; inviter, c'est créer la seconde.
 * Ce qu'on voit de la partie en transparence vient de la session de partie de
 * chacun, jamais du sandbox : rien de caché ne peut passer par ici.
 */

/** Partie finie : ses sandbox passent en lecture seule, le temps de garder son plan. */
export async function closeGameSandboxes(app: FastifyInstance, parentId: string): Promise<void> {
  const closed = await app.db
    .update(games)
    .set({ status: 'ended', expiresAt: new Date(Date.now() + SANDBOX_DAYS * 24 * 3600_000), updatedAt: new Date() })
    .where(and(eq(games.parentGameId, parentId), ne(games.status, 'ended')))
    .returning({ id: games.id });
  for (const g of closed) app.live.gameStatusChanged(g.id, 'ended');
}

export const gameSandboxRoutes: FastifyPluginAsyncZod = async (app) => {
  const security = [{ bearer: [] }];
  const errors = { 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };
  const shownName = sql<string>`coalesce(${players.callsign}, ${players.nickname})`;

  /** L'appelant dans sa partie, si l'on peut y ouvrir un sandbox. */
  async function callerInGame(p: Principal) {
    if (p.kind !== 'player') throw notFound();
    const [row] = await app.db
      .select({ status: games.status, kind: games.kind, playerId: players.id, nickname: players.nickname, callsign: players.callsign })
      .from(memberships)
      .innerJoin(games, eq(games.id, memberships.gameId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(eq(memberships.id, p.membershipId));
    if (!row || row.kind === 'sandbox') throw notFound();
    if (!p.teamId) throw forbidden('Il faut être dans une équipe pour ouvrir un sandbox.');
    if (!sandboxAllowedIn(row.status)) throw new HttpError(409, 'GAME_NOT_JOINABLE', 'Le sandbox s\'ouvre des inscriptions à la fin de la partie.');
    return { ...row, name: row.callsign || row.nickname, gameId: p.gameId, teamId: p.teamId };
  }

  /** Ajoute au sandbox des membres de l'équipe, dans la partie. Déjà là : rien ; parti : il revient. */
  async function invite(sandboxId: string, parent: { gameId: string; teamId: string }, membershipIds: string[], hostName: string) {
    // Battle Royale en solo (D99) : pas de coéquipiers.
    if (!membershipIds.length || soloGames.has(parent.gameId)) return;
    const guests = await app.db
      .select({ membershipId: memberships.id, playerId: memberships.playerId })
      .from(memberships)
      .where(and(inArray(memberships.id, membershipIds), eq(memberships.gameId, parent.gameId), eq(memberships.teamId, parent.teamId), isNull(memberships.removedAt)));
    const [sandbox] = await app.db.select({ name: games.name, teamId: teams.id }).from(games).innerJoin(teams, eq(teams.gameId, games.id)).where(eq(games.id, sandboxId));
    for (const g of guests) {
      const [added] = await app.db
        .insert(memberships)
        .values({ gameId: sandboxId, playerId: g.playerId, teamId: sandbox!.teamId, level: LEVEL.player })
        .onConflictDoUpdate({ target: [memberships.gameId, memberships.playerId], set: { removedAt: null }, setWhere: sql`${memberships.removedAt} is not null` })
        .returning({ id: memberships.id });
      if (!added) continue;
      const live = await loadLiveMember(app.db, app.live.presence, added.id);
      if (live) app.io.to(rooms.team(sandbox!.teamId)).emit('member:joined', live);
      app.io.to(rooms.player(g.membershipId)).emit('sandbox:invited', { id: sandboxId, name: sandbox!.name, hostName });
    }
  }

  const session = async (membershipId: string) => ({ kind: 'player' as const, token: await createPlayerSession(app.db, membershipId), profile: await loadProfile(app.db, membershipId) });

  app.get(
    '/me/sandboxes',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Sandbox de la partie ouverts par le joueur ou auxquels il est invité', security, response: { 200: z.array(gameSandboxSchema), ...errors } },
    },
    async (req) => {
      const me = await callerInGame(req.principal!);
      const mine = await app.db
        .select({ id: games.id, name: games.name, level: memberships.level })
        .from(memberships)
        .innerJoin(games, eq(games.id, memberships.gameId))
        .where(and(eq(games.parentGameId, me.gameId), ne(games.status, 'ended'), eq(memberships.playerId, me.playerId), isNull(memberships.removedAt)))
        .orderBy(games.createdAt);
      if (!mine.length) return [];
      const inGame = alias(memberships, 'in_game');
      const people = await app.db
        .select({ gameId: memberships.gameId, level: memberships.level, name: shownName, inGame: inGame.id })
        .from(memberships)
        .innerJoin(players, eq(players.id, memberships.playerId))
        .innerJoin(inGame, and(eq(inGame.playerId, memberships.playerId), eq(inGame.gameId, me.gameId)))
        .where(and(inArray(memberships.gameId, mine.map((s) => s.id)), isNull(memberships.removedAt)));
      return mine.map((s) => {
        const there = people.filter((x) => x.gameId === s.id);
        return { id: s.id, name: s.name, mine: s.level === LEVEL.commander, hostName: there.find((x) => x.level === LEVEL.commander)?.name ?? '', membershipIds: there.map((x) => x.inGame) };
      });
    },
  );

  app.post(
    '/me/sandboxes',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
      schema: {
        tags: ['joueur'],
        summary: 'Ouvrir un sandbox depuis sa partie et y inviter des membres de son équipe',
        description: 'Des inscriptions à la fin de la partie. La réponse porte une session de plus, pour le sandbox ; celle de la partie reste valable.',
        security,
        body: createGameSandboxSchema,
        response: { 201: acceptInviteResponseSchema, ...errors },
      },
    },
    async (req, reply) => {
      const me = await callerInGame(req.principal!);
      const membershipId = await createGroup(app, { nickname: me.name, name: req.body.name }, 'sandbox', { gameId: me.gameId, playerId: me.playerId });
      const res = await session(membershipId);
      await invite(res.profile.game.id, me, req.body.membershipIds, me.name);
      return reply.code(201).send(res);
    },
  );

  app.post(
    '/me/sandboxes/:sandboxId/open',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Entrer dans un sandbox de sa partie où l\'on est invité', security, params: z.object({ sandboxId: z.uuid() }), response: { 200: acceptInviteResponseSchema, ...errors } },
    },
    async (req) => {
      const me = await callerInGame(req.principal!);
      const [m] = await app.db
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(games, eq(games.id, memberships.gameId))
        .where(and(eq(games.id, req.params.sandboxId), eq(games.parentGameId, me.gameId), ne(games.status, 'ended'), eq(memberships.playerId, me.playerId), isNull(memberships.removedAt)));
      if (!m) throw notFound('Sandbox introuvable.');
      return session(m.id);
    },
  );

  app.post(
    '/me/sandbox/members',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Inviter d\'autres membres de l\'équipe dans son sandbox (créateur seulement)', security, body: inviteToSandboxSchema, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw notFound();
      const [sandbox] = await app.db.select({ parent: games.parentGameId, status: games.status }).from(games).where(eq(games.id, p.gameId));
      if (!sandbox?.parent) throw notFound('Sandbox introuvable.');
      if (p.level !== LEVEL.commander) throw forbidden('Seul l\'hôte du sandbox invite.');
      if (sandbox.status === 'ended') throw new HttpError(409, 'GAME_ARCHIVED', 'Sandbox fermé : la carte est en lecture seule.');
      const [me] = await app.db.select({ playerId: memberships.playerId, name: shownName }).from(memberships).innerJoin(players, eq(players.id, memberships.playerId)).where(eq(memberships.id, p.membershipId));
      const [parent] = await app.db
        .select({ teamId: memberships.teamId })
        .from(memberships)
        .where(and(eq(memberships.gameId, sandbox.parent), eq(memberships.playerId, me!.playerId), isNull(memberships.removedAt)));
      if (!parent?.teamId) throw forbidden('Vous n\'êtes plus dans la partie.');
      await invite(p.gameId, { gameId: sandbox.parent, teamId: parent.teamId }, req.body.membershipIds, me!.name);
      return reply.code(204).send(null);
    },
  );
};
