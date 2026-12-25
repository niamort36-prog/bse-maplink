import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  apiErrorSchema,
  canTransition,
  createGameSchema,
  DELETABLE_STATUSES,
  DEFAULT_RANKS,
  gameCoverSchema,
  gameListItemSchema,
  gameSchema,
  memberSchema,
  orderSchema,
  rankSchema,
  ranksInputSchema,
  statusChangeSchema,
  stopGameSchema,
  teamInputSchema,
  teamPatchSchema,
  teamSchema,
  updateGameSchema,
} from '@bse/shared';
import { gameCovers, gameOrgas, games, memberships, players, ranks, teams, units } from '../db/schema.js';
import { requireAccount, requireSession } from '../auth/guard.js';
import { assertMutable, listGamesForAccount, loadGame, requireGameOrga } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { deleteGames } from './purge.js';
import { applyGameStatus } from './status.js';
import { rooms } from '../live/rooms.js';
import { asIs, imageMime } from '../objects/routes.js';

const gameParams = z.object({ gameId: z.uuid() });
const security = [{ bearer: [] }];

const toTeam = (t: typeof teams.$inferSelect) => ({ id: t.id, gameId: t.gameId, name: t.name, color: t.color, defaultSidc: t.defaultSidc });

export const gameRoutes: FastifyPluginAsyncZod = async (app) => {
  /* ---------- Parties (§3.1) ---------- */

  app.get(
    '/games',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['parties'],
        summary: 'Parties dont je suis orga (toutes pour le super-admin)',
        description: "Un orga ne voit que les parties dont il est orga. Le super-admin les voit toutes, sauf avec `scope=mine` (les siennes seulement, ce que la console affiche par défaut).",
        security,
        querystring: z.object({ scope: z.enum(['mine', 'all']).default('all') }),
        response: { 200: z.array(gameListItemSchema) },
      },
    },
    async (req) => {
      const p = req.principal!;
      if (p.kind !== 'account') return [];
      const list = await listGamesForAccount(app.db, p.accountId, p.role === 'superadmin' && req.query.scope === 'all');
      // Clé API limitée à certaines parties : on ne montre qu'elles.
      const only = p.apiKey?.gameIds;
      return only ? list.filter((g) => only.includes(g.id)) : list;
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
      // Partie archivée : figée, sauf sa durée de conservation (§9), qu'on peut encore allonger ou réduire.
      const onlyRetention = Object.keys(req.body).every((k) => k === 'retentionDays');
      if (!onlyRetention) assertMutable(game);
      const { startsAt, endsAt, aggregationZoom, quickMessages, modes, flagRules, escortRules, rushRules, brRules, commandRules, mortarLink, medicLink, disabledFeatures, ...rest } = req.body;
      const patch: Partial<typeof games.$inferInsert> = { ...rest, updatedAt: new Date() };
      const settings = {
        ...(aggregationZoom !== undefined ? { aggregationZoom } : {}),
        ...(quickMessages !== undefined ? { quickMessages } : {}),
        ...(modes !== undefined ? { modes: [...new Set(modes)] } : {}),
        ...(flagRules !== undefined ? { flagRules } : {}),
        ...(escortRules !== undefined ? { escortRules: await app.escort.checkRules(game.id, escortRules) } : {}),
        ...(commandRules !== undefined ? { commandRules } : {}),
        ...(disabledFeatures !== undefined ? { disabledFeatures: [...new Set(disabledFeatures)] } : {}),
        ...(rushRules !== undefined ? { rushRules: await app.rush.checkRules(game.id, rushRules) } : {}),
        ...(brRules !== undefined ? { brRules: await app.br.checkRules(game.id, brRules) } : {}),
        ...(mortarLink !== undefined ? { mortarLink: await app.mortars.checkLink(game.id, mortarLink) } : {}),
        ...(medicLink !== undefined ? { medicLink: await app.medic.checkLink(game.id, medicLink) } : {}),
      };
      if (Object.keys(settings).length > 0) {
        patch.settings = sql`${games.settings} || ${JSON.stringify(settings)}::jsonb` as unknown as Record<string, unknown>;
      }
      if (startsAt !== undefined) patch.startsAt = startsAt ? new Date(startsAt) : null;
      if (endsAt !== undefined) patch.endsAt = endsAt ? new Date(endsAt) : null;
      await app.db.update(games).set(patch).where(eq(games.id, game.id));
      // Mode activé ou retiré : chacun relit ses drapeaux (D71).
      if (modes !== undefined || flagRules !== undefined) app.io?.to(rooms.game(game.id)).emit('flags:changed');
      // Escorte (D77) : règles ou mode changés, chacun relit son état.
      if (modes !== undefined || escortRules !== undefined) app.io?.to(rooms.game(game.id)).emit('escort:changed');
      // Profils d'options (D95) : les téléphones masquent ou rendent leurs outils sans recharger.
      if (disabledFeatures !== undefined) app.io?.to(rooms.game(game.id)).emit('game:features', { disabledFeatures: [...new Set(disabledFeatures)] });
      // Économie de perks (D88) : prix et soldes relus.
      if (commandRules !== undefined) await app.command.changed(game.id);
      // Ruée (D87) : idem.
      if (modes !== undefined || rushRules !== undefined) await app.rush.changed(game.id);
      // Battle Royale (D99) : idem ; passer en solo ou en revenir reconnecte les joueurs.
      if (modes !== undefined || brRules !== undefined) await app.br.changed(game.id);
      // BravoSierraMortar (D79) : liaison changée, chacun relit les mortiers.
      if (mortarLink !== undefined) {
        app.mortars.linkChanged(game.id);
        app.io?.to(rooms.game(game.id)).emit('mortar:changed');
      }
      // BSE Médical (D103) : les téléphones relisent leur bouton médical.
      if (medicLink !== undefined) {
        app.medic.linkChanged(game.id);
        app.io?.to(rooms.game(game.id)).emit('medic:changed');
      }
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
      await applyGameStatus(app, game, to);
      return loadGame(app.db, game.id);
    },
  );

  app.post(
    '/games/:gameId/stop',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['parties'],
        summary: 'Arrêt de jeu : pause et alerte plein écran à tous les joueurs, à accuser comme un ordre (D142)',
        description: 'Le jeu reprend en repassant la partie « en cours ». Déjà en pause : seule l\'alerte part.',
        security,
        params: gameParams,
        body: stopGameSchema,
        response: { 200: orderSchema, 409: apiErrorSchema },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (game.status !== 'running' && game.status !== 'paused') throw new HttpError(409, 'BAD_TRANSITION', "La partie n'est pas en cours.");
      const order = await app.chat.stopGame(game.id, req.body);
      // Renvoi d'un ancien arrêt, le jeu ayant repris depuis : on ne remet pas en pause.
      if (game.status === 'running' && order.kind === 'stop') await applyGameStatus(app, game, 'paused');
      return order;
    },
  );

  app.delete(
    '/games/:gameId',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['parties'],
        summary: 'Supprimer une partie et tout son historique (impossible en cours de jeu)',
        security,
        params: gameParams,
        response: { 204: z.null(), 409: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (!DELETABLE_STATUSES.includes(game.status)) {
        throw new HttpError(409, 'GAME_RUNNING', 'Partie en cours : terminez-la avant de la supprimer.');
      }
      await deleteGames(app, [game.id]);
      app.log.info({ gameId: game.id }, 'partie supprimée par un orga');
      return reply.code(204).send(null);
    },
  );

  /* ---------- Photo de la partie (D118), vue des seuls orgas ---------- */

  app.get(
    '/games/:gameId/cover',
    { preHandler: requireAccount, schema: { tags: ['parties'], summary: 'Photo de la partie', security, params: gameParams, response: { 200: z.any(), 404: apiErrorSchema } } },
    async (req, reply) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      const [row] = await app.db.select().from(gameCovers).where(eq(gameCovers.gameId, req.params.gameId));
      if (!row) throw notFound('Cette partie n\'a pas de photo.');
      return reply.header('cache-control', 'private, no-cache').type(row.mime).serializer(asIs).send(row.image);
    },
  );

  app.put(
    '/games/:gameId/cover',
    {
      preHandler: requireAccount,
      bodyLimit: 2 * 1024 * 1024,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
      schema: { tags: ['parties'], summary: 'Choisir la photo de la partie : JPEG, PNG ou WebP en base64, 1 Mo au plus', security, params: gameParams, body: gameCoverSchema, response: { 204: z.null(), 400: apiErrorSchema, 409: apiErrorSchema } },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      const image = Buffer.from(req.body.image, 'base64');
      const mime = imageMime(image);
      if (!mime) throw new HttpError(400, 'VALIDATION', 'Image JPEG, PNG ou WebP attendue.');
      const values = { mime, image, updatedAt: new Date() };
      await app.db.insert(gameCovers).values({ gameId: game.id, ...values }).onConflictDoUpdate({ target: gameCovers.gameId, set: values });
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/games/:gameId/cover',
    { preHandler: requireAccount, schema: { tags: ['parties'], summary: 'Retirer la photo de la partie', security, params: gameParams, response: { 204: z.null(), 409: apiErrorSchema } } },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      await app.db.delete(gameCovers).where(eq(gameCovers.gameId, game.id));
      return reply.code(204).send(null);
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
    { preHandler: requireAccount, schema: { tags: ['équipes'], summary: 'Modifier une équipe', security, params: teamParams, body: teamPatchSchema, response: { 200: teamSchema } } },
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
