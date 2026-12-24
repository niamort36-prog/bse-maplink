import type { FastifyRequest } from 'fastify';
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  acceptInviteResponseSchema,
  acceptInviteSchema,
  apiErrorSchema,
  checkInvite,
  createInviteSchema,
  inviteSchema,
  invitePreviewSchema,
  LEVEL,
  cleanText,
} from '@bse/shared';
import { gameOrgas, games, invites, memberships, players, ranks, teams, units } from '../db/schema.js';
import { bearerToken, requireSession } from '../auth/guard.js';
import { createPlayerSession, resolveToken } from '../auth/sessions.js';
import { assertMutable, isGameOrga, loadGame } from '../access/games.js';
import { HttpError, notFound, unauthenticated } from '../errors.js';
import { loadProfile } from '../players/profile.js';
import { loadLiveMember } from '../live/snapshot.js';
import { memberAudience } from '../live/rooms.js';
import { decryptToken, encryptToken, hashInviteToken, newInviteToken, verifyInviteSignature } from './token.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const tokenParams = z.object({ token: z.string().min(10).max(200) });

const INVITE_ERRORS: Record<string, string> = {
  LEVEL_TOO_HIGH: 'Vous ne pouvez inviter qu’à un grade strictement inférieur au vôtre.',
  OTHER_TEAM: 'Vous ne pouvez inviter que dans votre propre équipe.',
  OUT_OF_BRANCH: 'Vous ne pouvez inviter que dans votre propre branche de l’ORBAT.',
  TEAM_REQUIRED: 'Une invitation de joueur doit désigner une équipe.',
  ORGA_ONLY: 'Seul un orga peut inviter un autre orga.',
};

/** Partie où l'on peut encore rejoindre (§3.1 : « ouverte aux inscriptions » et après). */
const JOINABLE = new Set(['open', 'running', 'paused']);

export const inviteRoutes: FastifyPluginAsyncZod = async (app) => {
  const secret = app.config.INVITE_SECRET;

  const toInvite = (i: typeof invites.$inferSelect) => ({
    id: i.id,
    gameId: i.gameId,
    teamId: i.teamId,
    unitId: i.unitId,
    level: i.level,
    marshal: i.marshal,
    token: decryptToken(secret, i.tokenCiphertext),
    expiresAt: i.expiresAt?.toISOString() ?? null,
    maxUses: i.maxUses,
    uses: i.uses,
    revokedAt: i.revokedAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
  });

  /* ---------- Émettre (§3.6, §4.9) ---------- */

  app.post(
    '/games/:gameId/invites',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
      schema: {
        tags: ['invitations'],
        summary: 'Créer une invitation QR (orga, ou gradé pour un grade inférieur dans sa branche)',
        security,
        params: gameParams,
        body: createInviteSchema,
        response: { 201: inviteSchema, 403: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const p = req.principal!;
      const { gameId } = req.params;
      const game = await loadGame(app.db, gameId);
      const orga = await isGameOrga(app.db, p, gameId);
      if (!orga && (p.kind !== 'player' || p.gameId !== gameId)) throw notFound('Partie introuvable.');
      assertMutable(game);
      const [linked] = await app.db.select({ parent: games.parentGameId }).from(games).where(eq(games.id, gameId));
      if (linked?.parent) throw new HttpError(403, 'INVITE_FORBIDDEN', 'On invite dans ce sandbox depuis l\'ORBAT de la partie.');

      const body = req.body;
      if (body.teamId) {
        const [team] = await app.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, body.teamId), eq(teams.gameId, gameId)));
        if (!team) throw notFound('Équipe introuvable.');
      }
      const teamUnits = body.teamId
        ? await app.db.select({ id: units.id, parentId: units.parentId }).from(units).where(eq(units.teamId, body.teamId))
        : [];
      if (body.unitId && !teamUnits.some((u) => u.id === body.unitId)) throw notFound('Unité introuvable dans cette équipe.');

      let createdByMembershipId: string | null = null;
      let verdict;
      if (body.marshal) {
        // Marshall (D93) : l'orga seulement, sans équipe ni unité.
        verdict = orga ? { ok: true as const } : { ok: false as const, reason: 'ORGA_ONLY' };
      } else if (orga) {
        verdict = checkInvite({ kind: 'orga' }, body, teamUnits);
      } else if (p.kind === 'player') {
        const [me] = await app.db.select({ unitId: memberships.unitId }).from(memberships).where(eq(memberships.id, p.membershipId));
        createdByMembershipId = p.membershipId;
        verdict = checkInvite({ kind: 'member', level: p.level, teamId: p.teamId, unitId: me?.unitId ?? null }, body, teamUnits);
      }
      if (!verdict?.ok) {
        throw new HttpError(403, 'INVITE_FORBIDDEN', INVITE_ERRORS[verdict?.reason ?? ''] ?? 'Invitation non autorisée.');
      }

      const token = newInviteToken(secret);
      const [invite] = await app.db
        .insert(invites)
        .values({
          gameId,
          teamId: body.level === LEVEL.orga || body.marshal ? null : body.teamId,
          unitId: body.level === LEVEL.orga || body.marshal ? null : body.unitId,
          level: body.marshal ? LEVEL.player : body.level,
          marshal: body.marshal,
          tokenHash: hashInviteToken(token),
          tokenCiphertext: encryptToken(secret, token),
          createdByAccountId: p.kind === 'account' ? p.accountId : null,
          createdByMembershipId,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
          maxUses: body.maxUses,
        })
        .returning();
      return reply.code(201).send(toInvite(invite!));
    },
  );

  app.get(
    '/games/:gameId/invites',
    {
      preHandler: requireSession,
      schema: { tags: ['invitations'], summary: 'Invitations (toutes pour l\'orga, les miennes pour un gradé)', security, params: gameParams, response: { 200: z.array(inviteSchema) } },
    },
    async (req) => {
      const p = req.principal!;
      const { gameId } = req.params;
      if (await isGameOrga(app.db, p, gameId)) {
        const rows = await app.db.select().from(invites).where(eq(invites.gameId, gameId)).orderBy(desc(invites.createdAt));
        return rows.map(toInvite);
      }
      if (p.kind !== 'player' || p.gameId !== gameId) throw notFound('Partie introuvable.');
      const rows = await app.db
        .select()
        .from(invites)
        .where(and(eq(invites.gameId, gameId), eq(invites.createdByMembershipId, p.membershipId)))
        .orderBy(desc(invites.createdAt));
      return rows.map(toInvite);
    },
  );

  app.post(
    '/invites/:inviteId/revoke',
    {
      preHandler: requireSession,
      schema: { tags: ['invitations'], summary: 'Révoquer une invitation', security, params: z.object({ inviteId: z.uuid() }), response: { 200: inviteSchema } },
    },
    async (req) => {
      const p = req.principal!;
      const [invite] = await app.db.select().from(invites).where(eq(invites.id, req.params.inviteId));
      if (!invite) throw notFound('Invitation introuvable.');
      const allowed =
        (await isGameOrga(app.db, p, invite.gameId)) || (p.kind === 'player' && p.membershipId === invite.createdByMembershipId);
      if (!allowed) throw notFound('Invitation introuvable.');
      const [updated] = await app.db
        .update(invites)
        .set({ revokedAt: invite.revokedAt ?? new Date() })
        .where(eq(invites.id, invite.id))
        .returning();
      return toInvite(updated!);
    },
  );

  /* ---------- Utiliser (§4.1) ---------- */

  /** Lit et valide une invitation à partir du jeton. Erreurs distinctes pour un message clair au joueur. */
  async function findValidInvite(token: string) {
    // Signature vérifiée d'abord : un jeton forgé ne coûte pas de requête SQL.
    if (!verifyInviteSignature(secret, token)) throw new HttpError(404, 'INVITE_INVALID', 'Invitation invalide.');
    const [invite] = await app.db.select().from(invites).where(eq(invites.tokenHash, hashInviteToken(token)));
    if (!invite) throw new HttpError(404, 'INVITE_INVALID', 'Invitation invalide.');
    if (invite.revokedAt) throw new HttpError(410, 'INVITE_REVOKED', 'Cette invitation a été révoquée.');
    if (invite.expiresAt && invite.expiresAt.getTime() <= Date.now()) throw new HttpError(410, 'INVITE_EXPIRED', 'Cette invitation a expiré.');
    if (invite.maxUses !== null && invite.uses >= invite.maxUses) {
      throw new HttpError(410, 'INVITE_EXHAUSTED', 'Cette invitation a atteint son nombre d’utilisations.');
    }
    return invite;
  }

  /**
   * Limite par adresse ET par invitation : au briefing, des dizaines de joueurs
   * partagent la même IP (wifi du terrain, 4G derrière le NAT de l'opérateur).
   * Une limite par IP seule bloquerait le scan après quelques personnes. Le
   * jeton étant signé, en essayer au hasard échoue sans toucher la base.
   */
  const perInvite = (max: number) => ({
    max,
    timeWindow: '1 minute',
    keyGenerator: (req: FastifyRequest) => `${req.ip}|${(req.params as { token?: string }).token?.slice(0, 24) ?? ''}`,
  });

  app.get(
    '/invites/:token/preview',
    {
      config: { rateLimit: perInvite(60) },
      schema: { tags: ['invitations'], summary: 'Aperçu public d\'une invitation (avant de la rejoindre)', params: tokenParams, response: { 200: invitePreviewSchema, 404: apiErrorSchema, 410: apiErrorSchema } },
    },
    async (req) => {
      const invite = await findValidInvite(req.params.token);
      const [row] = await app.db
        .select({ gameName: games.name, gameStatus: games.status, teamName: teams.name, unitName: units.name, rankLabel: ranks.label })
        .from(games)
        .leftJoin(teams, invite.teamId ? eq(teams.id, invite.teamId) : sql`false`)
        .leftJoin(units, invite.unitId ? eq(units.id, invite.unitId) : sql`false`)
        .leftJoin(ranks, and(eq(ranks.gameId, games.id), eq(ranks.level, invite.level)))
        .where(eq(games.id, invite.gameId));
      if (!row) throw new HttpError(404, 'INVITE_INVALID', 'Invitation invalide.');
      return {
        gameName: row.gameName,
        gameStatus: row.gameStatus,
        teamName: row.teamName,
        unitName: row.unitName,
        level: invite.level,
        rankLabel: invite.marshal ? 'Marshall' : invite.level === LEVEL.orga ? 'Orga' : (row.rankLabel ?? `Niveau ${invite.level}`),
        marshal: invite.marshal,
      };
    },
  );

  app.post(
    '/invites/:token/accept',
    {
      config: { rateLimit: perInvite(40) },
      schema: {
        tags: ['invitations'],
        summary: 'Rejoindre une partie avec une invitation. Joueur : crée la session. Orga : exige d\'être connecté.',
        params: tokenParams,
        body: acceptInviteSchema,
        response: { 200: acceptInviteResponseSchema, 404: apiErrorSchema, 409: apiErrorSchema, 410: apiErrorSchema },
      },
    },
    async (req) => {
      const invite = await findValidInvite(req.params.token);
      const game = await loadGame(app.db, invite.gameId);

      /** Consomme une utilisation, de façon atomique : deux scans simultanés ne dépassent pas le quota. */
      const consume = async (tx: Pick<typeof app.db, 'update'>) => {
        const used = await tx
          .update(invites)
          .set({ uses: sql`${invites.uses} + 1` })
          .where(
            and(
              eq(invites.id, invite.id),
              isNull(invites.revokedAt),
              or(isNull(invites.maxUses), lt(invites.uses, invites.maxUses)),
              or(isNull(invites.expiresAt), gt(invites.expiresAt, new Date())),
            ),
          )
          .returning({ id: invites.id });
        if (used.length === 0) throw new HttpError(410, 'INVITE_EXHAUSTED', 'Cette invitation a atteint son nombre d’utilisations.');
      };

      if (invite.level === LEVEL.orga) {
        const token = bearerToken(req.headers.authorization);
        const principal = token ? await resolveToken(app.db, token) : null;
        if (principal?.kind !== 'account') throw unauthenticated();
        await app.db.transaction(async (tx) => {
          await consume(tx);
          await tx.insert(gameOrgas).values({ gameId: game.id, accountId: principal.accountId }).onConflictDoNothing();
        });
        return { kind: 'orga' as const, gameId: game.id };
      }

      assertMutable(game);
      if (!JOINABLE.has(game.status)) {
        throw new HttpError(409, 'GAME_NOT_JOINABLE', "Cette partie n'est pas encore ouverte aux inscriptions.");
      }
      const nickname = req.body.nickname;
      if (!nickname) throw new HttpError(400, 'VALIDATION', 'Choisissez un pseudo.');
      const membershipId = await app.db.transaction(async (tx) => {
        await consume(tx);
        const [player] = await tx
          .insert(players)
          .values({ nickname: cleanText(nickname), callsign: req.body.callsign ? cleanText(req.body.callsign) : req.body.callsign, individualRole: req.body.individualRole })
          .returning({ id: players.id });
        const [membership] = await tx
          .insert(memberships)
          .values({ gameId: game.id, playerId: player!.id, teamId: invite.teamId, unitId: invite.unitId, level: invite.level, marshal: invite.marshal })
          .returning({ id: memberships.id });
        return membership!.id;
      });
      const token = await createPlayerSession(app.db, membershipId);
      // Les coéquipiers et les orgas voient arriver le nouveau membre.
      const joined = await loadLiveMember(app.db, app.live.presence, membershipId);
      if (joined) {
        app.io.to(memberAudience(game.id, joined.teamId, membershipId)).emit('member:joined', joined);
        app.bus.publish(game.id, 'member.joined', { member: joined });
      }
      return { kind: 'player' as const, token, profile: await loadProfile(app.db, membershipId) };
    },
  );
};
