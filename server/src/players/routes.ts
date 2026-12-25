import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { apiErrorSchema, canTrimReplay, cleanText, playerProfileSchema, pushTargetSchema, updateMeSchema } from '@bse/shared';
import { games, memberships, players } from '../db/schema.js';
import { memberAudience, visibleMarshal } from '../live/rooms.js';
import { loadLiveMember } from '../live/snapshot.js';
import { requireSession } from '../auth/guard.js';
import { revokeSession } from '../auth/sessions.js';
import { forbidden } from '../errors.js';
import { loadProfile } from './profile.js';
import { removeMember } from '../live/removal.js';

const security = [{ bearer: [] }];

export const playerRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/me',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Profil du joueur de la session (reprise après fermeture de l\'app)', security, response: { 200: playerProfileSchema, 403: apiErrorSchema } },
    },
    async (req) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw forbidden('Réservé aux joueurs.');
      return loadProfile(app.db, p.membershipId);
    },
  );

  app.patch(
    '/me',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Changer son indicatif ou son rôle (et donc son symbole OTAN)', security, body: updateMeSchema, response: { 200: playerProfileSchema, 403: apiErrorSchema } },
    },
    async (req) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw forbidden('Réservé aux joueurs.');
      const [m] = await app.db.select({ playerId: memberships.playerId }).from(memberships).where(eq(memberships.id, p.membershipId));
      const patch = {
        ...req.body,
        ...(req.body.callsign !== undefined ? { callsign: req.body.callsign ? cleanText(req.body.callsign) : null } : {}),
      };
      if (m && Object.keys(patch).length > 0) await app.db.update(players).set(patch).where(eq(players.id, m.playerId));
      const live = await loadLiveMember(app.db, app.live.presence, p.membershipId);
      if (live) app.io.to(memberAudience(p.gameId, p.teamId, p.membershipId, visibleMarshal(p))).emit('member:updated', live);
      return loadProfile(app.db, p.membershipId);
    },
  );

  app.get(
    '/me/push',
    {
      preHandler: requireSession,
      schema: { tags: ['joueur'], summary: 'Clé publique des notifications du site (Web Push, D144)', security, response: { 200: z.object({ vapidKey: z.string() }) } },
    },
    async () => ({ vapidKey: app.push.vapidKey }),
  );

  app.put(
    '/me/push',
    {
      preHandler: requireSession,
      schema: {
        tags: ['joueur'],
        summary: 'Recevoir les notifications de la partie app fermée (D144)',
        description: 'Un appareil par session, remplacé à chaque appel ; muet dès que la session est révoquée.',
        security,
        body: pushTargetSchema,
        response: { 204: z.null(), 403: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const p = req.principal!;
      if (p.kind !== 'player') throw forbidden('Réservé aux joueurs.');
      await app.push.register(p.sessionId, req.body);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/me/logout',
    {
      preHandler: requireSession,
      // « Quitter » (D63) : le joueur sort de la partie. Sinon, revenir par un nouveau QR
      // créait un second membre et l'ancien restait dans l'ORBAT et sur la carte.
      schema: { tags: ['joueur'], summary: 'Quitter la partie : session révoquée, joueur retiré (historique conservé)', security, response: { 204: z.null() } },
    },
    async (req, reply) => {
      const p = req.principal!;
      const [game] = p.kind === 'player' ? await app.db.select({ status: games.status }).from(games).where(eq(games.id, p.gameId)) : [];
      // Partie finie : personne n'en sort plus, le replay garde qui a joué. Seule la session s'arrête.
      if (p.kind === 'player' && game && !canTrimReplay(game.status)) await removeMember(app, p.gameId, p.membershipId, 'player_left');
      else await revokeSession(app.db, p.sessionId);
      return reply.code(204).send(null);
    },
  );
};
