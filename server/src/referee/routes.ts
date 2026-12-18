import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { apiErrorSchema, createRefereeNoteSchema, marshalVisibilitySchema, playerProfileSchema, refereeNoteSchema, type RefereeNote } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import type { Principal } from '../auth/sessions.js';
import { assertMutable, isGameOrga, loadGame } from '../access/games.js';
import { memberships, players, refereeNotes, units } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { loadLiveMember } from '../live/snapshot.js';
import { loadProfile } from '../players/profile.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

const nameOf = sql<string>`coalesce(${players.callsign}, ${players.nickname})`;

/**
 * Arbitrage (D93) : le Marshall (ou l'orga) note un joueur ou une unité — bon point
 * ou avertissement —, gardé au journal (replay, bilan) et signalé à qui est noté.
 * Le Marshall choisit aussi d'être visible ou non sur la carte des joueurs.
 */
export const refereeRoutes: FastifyPluginAsyncZod = async (app) => {
  /** Orga de la partie, ou Marshall de cette partie ; sinon la partie est « introuvable ». */
  async function referee(p: Principal, gameId: string): Promise<{ byName: string; byMembershipId: string | null; byAccountId: string | null }> {
    if (await isGameOrga(app.db, p, gameId)) return { byName: 'Orga', byMembershipId: null, byAccountId: p.kind === 'account' ? p.accountId : null };
    if (p.kind === 'player' && p.gameId === gameId && p.marshal) {
      const [me] = await app.db.select({ name: nameOf }).from(memberships).innerJoin(players, eq(players.id, memberships.playerId)).where(eq(memberships.id, p.membershipId));
      return { byName: me?.name ?? 'Marshall', byMembershipId: p.membershipId, byAccountId: null };
    }
    if (p.kind === 'player' && p.gameId === gameId) throw new HttpError(403, 'FORBIDDEN', 'Réservé aux orgas et aux Marshalls.');
    throw notFound('Partie introuvable.');
  }

  const toNote = (r: typeof refereeNotes.$inferSelect, targetName: string, byName: string): RefereeNote => ({
    id: r.id,
    gameId: r.gameId,
    kind: r.kind as RefereeNote['kind'],
    membershipId: r.targetMembershipId,
    unitId: r.targetUnitId,
    teamId: r.teamId,
    targetName,
    note: r.note,
    byName,
    createdAt: r.createdAt.toISOString(),
  });

  app.get(
    '/games/:gameId/referee-notes',
    {
      preHandler: requireSession,
      schema: { tags: ['arbitrage'], summary: 'Bons points et avertissements de la partie (orga, Marshall)', security, params: gameParams, response: { 200: z.array(refereeNoteSchema), ...errors } },
    },
    async (req) => {
      const { gameId } = req.params;
      await referee(req.principal!, gameId);
      const rows = await app.db
        .select({ n: refereeNotes, player: nameOf, unit: units.name })
        .from(refereeNotes)
        .leftJoin(memberships, eq(memberships.id, refereeNotes.targetMembershipId))
        .leftJoin(players, eq(players.id, memberships.playerId))
        .leftJoin(units, eq(units.id, refereeNotes.targetUnitId))
        .where(eq(refereeNotes.gameId, gameId))
        .orderBy(desc(refereeNotes.createdAt));
      const by = await app.db
        .select({ id: memberships.id, name: nameOf })
        .from(memberships)
        .innerJoin(players, eq(players.id, memberships.playerId))
        .where(and(eq(memberships.gameId, gameId), eq(memberships.marshal, true)));
      const byName = new Map(by.map((b) => [b.id, b.name]));
      return rows.map(({ n, player, unit }) => toNote(n, player ?? unit ?? '?', n.byMembershipId ? (byName.get(n.byMembershipId) ?? 'Marshall') : 'Orga'));
    },
  );

  app.post(
    '/games/:gameId/referee-notes',
    {
      preHandler: requireSession,
      schema: {
        tags: ['arbitrage'],
        summary: 'Donner un bon point ou un avertissement à un joueur ou une unité',
        security,
        params: gameParams,
        body: createRefereeNoteSchema,
        response: { 201: refereeNoteSchema, ...errors },
      },
    },
    async (req, reply) => {
      const { gameId } = req.params;
      const by = await referee(req.principal!, gameId);
      assertMutable(await loadGame(app.db, gameId));
      const body = req.body;
      let teamId: string | null = null;
      let targetName = '?';
      if (body.membershipId) {
        const [m] = await app.db
          .select({ teamId: memberships.teamId, name: nameOf, marshal: memberships.marshal })
          .from(memberships)
          .innerJoin(players, eq(players.id, memberships.playerId))
          .where(and(eq(memberships.id, body.membershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
        if (!m || m.marshal) throw notFound('Joueur introuvable dans cette partie.');
        teamId = m.teamId;
        targetName = m.name;
      } else {
        const [u] = await app.db.select({ teamId: units.teamId, name: units.name }).from(units).where(and(eq(units.id, body.unitId!), eq(units.gameId, gameId)));
        if (!u) throw notFound('Unité introuvable dans cette partie.');
        teamId = u.teamId;
        targetName = u.name;
      }
      const [row] = await app.db
        .insert(refereeNotes)
        .values({
          gameId,
          kind: body.kind,
          targetMembershipId: body.membershipId,
          targetUnitId: body.unitId,
          teamId,
          note: body.note || null,
          byMembershipId: by.byMembershipId,
          byAccountId: by.byAccountId,
        })
        .returning();
      const note = toNote(row!, targetName, by.byName);
      await logEvent(app, {
        gameId,
        type: 'referee_note',
        payload: { kind: note.kind, membershipId: note.membershipId, unitId: note.unitId, teamId, targetName, note: note.note, byName: note.byName },
        isKeyEvent: note.kind === 'warning',
      });
      // Qui est noté le sait : le joueur, ou toute l'unité (et ses sous-unités).
      app.io.to(note.membershipId ? rooms.player(note.membershipId) : rooms.unit(note.unitId!)).emit('referee:note', note);
      return reply.code(201).send(note);
    },
  );

  app.put(
    '/games/:gameId/marshal/visibility',
    {
      preHandler: requireSession,
      schema: {
        tags: ['arbitrage'],
        summary: 'Marshall : être visible ou non sur la carte des joueurs',
        security,
        params: gameParams,
        body: marshalVisibilitySchema,
        response: { 200: playerProfileSchema, ...errors },
      },
    },
    async (req) => {
      const p = req.principal!;
      const { gameId } = req.params;
      if (p.kind !== 'player' || p.gameId !== gameId) throw notFound('Partie introuvable.');
      if (!p.marshal) throw new HttpError(403, 'FORBIDDEN', 'Réservé aux Marshalls.');
      const visible = req.body.visible;
      await app.db.update(memberships).set({ marshalVisible: visible }).where(eq(memberships.id, p.membershipId));
      // Les joueurs le voient apparaître ou disparaître ; l'orga le voit toujours.
      const players = app.io.to(rooms.game(gameId)).except([rooms.orga(gameId), rooms.player(p.membershipId)]);
      if (visible) {
        const live = await loadLiveMember(app.db, app.live.presence, p.membershipId);
        if (live) players.emit('member:joined', live);
      } else {
        players.emit('member:removed', { membershipId: p.membershipId });
      }
      // Reconnexion forcée : sa nouvelle visibilité vient avec sa session (comme D34).
      app.io.in(rooms.player(p.membershipId)).disconnectSockets();
      return loadProfile(app.db, p.membershipId);
    },
  );
};
