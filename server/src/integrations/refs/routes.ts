import { and, eq, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EXTERNAL_REF_ENTITIES, apiErrorSchema, externalRefEntrySchema, externalRefsSchema, type ExternalRefEntry } from '@bse/shared';
import { requireSession } from '../../auth/guard.js';
import { assertMutable, requireGameOrga } from '../../access/games.js';
import { games, memberships, players, teams, units } from '../../db/schema.js';
import { notFound } from '../../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const refParams = gameParams.extend({ entity: z.enum(EXTERNAL_REF_ENTITIES), id: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/**
 * Références externes (§10) : une application tierce accroche ses propres
 * identifiants aux parties, équipes, unités et joueurs (`member` = id
 * d'adhésion, comme partout dans l'API). Les identifiants BSE restent des
 * UUID stables.
 */
export const externalRefRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/external-refs',
    {
      preHandler: requireSession,
      schema: {
        tags: ['parties'],
        summary: 'Lister les références externes posées sur la partie et ses entités (orga)',
        security,
        params: gameParams,
        response: { 200: z.array(externalRefEntrySchema), ...errors },
      },
    },
    async (req) => {
      const gameId = (await requireGameOrga(app.db, req.principal, req.params.gameId)).id;
      const nonEmpty = (col: AnyPgColumn) => sql`${col} <> '{}'::jsonb`;
      const [g, t, u, m] = await Promise.all([
        app.db.select({ id: games.id, refs: games.externalRefs }).from(games).where(and(eq(games.id, gameId), nonEmpty(games.externalRefs))),
        app.db.select({ id: teams.id, refs: teams.externalRefs }).from(teams).where(and(eq(teams.gameId, gameId), nonEmpty(teams.externalRefs))),
        app.db.select({ id: units.id, refs: units.externalRefs }).from(units).where(and(eq(units.gameId, gameId), nonEmpty(units.externalRefs))),
        app.db
          .select({ id: memberships.id, refs: players.externalRefs })
          .from(memberships)
          .innerJoin(players, eq(players.id, memberships.playerId))
          .where(and(eq(memberships.gameId, gameId), nonEmpty(players.externalRefs))),
      ]);
      const tag = (entity: ExternalRefEntry['entity']) => (r: { id: string; refs: Record<string, string> }) => ({ entity, id: r.id, refs: r.refs });
      return [...g.map(tag('game')), ...t.map(tag('team')), ...u.map(tag('unit')), ...m.map(tag('member'))];
    },
  );

  app.put(
    '/games/:gameId/external-refs/:entity/:id',
    {
      preHandler: requireSession,
      schema: {
        tags: ['parties'],
        summary: 'Remplacer les références externes d\'une entité (orga)',
        description: 'Corps : `{ "<app>": "<identifiant>" }`. Un objet vide efface tout.',
        security,
        params: refParams,
        body: externalRefsSchema,
        response: { 200: externalRefEntrySchema, ...errors },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      const { entity, id } = req.params;
      const refs = req.body;
      let done: Array<{ id: string }> = [];
      if (entity === 'game') {
        done = id === game.id ? await app.db.update(games).set({ externalRefs: refs }).where(eq(games.id, id)).returning({ id: games.id }) : [];
      } else if (entity === 'team') {
        done = await app.db.update(teams).set({ externalRefs: refs }).where(and(eq(teams.id, id), eq(teams.gameId, game.id))).returning({ id: teams.id });
      } else if (entity === 'unit') {
        done = await app.db.update(units).set({ externalRefs: refs }).where(and(eq(units.id, id), eq(units.gameId, game.id))).returning({ id: units.id });
      } else {
        const [m] = await app.db.select({ playerId: memberships.playerId }).from(memberships).where(and(eq(memberships.id, id), eq(memberships.gameId, game.id)));
        if (m) done = await app.db.update(players).set({ externalRefs: refs }).where(eq(players.id, m.playerId)).returning({ id: players.id });
      }
      if (done.length === 0) throw notFound('Élément introuvable dans cette partie.');
      return { entity, id, refs };
    },
  );
};
