import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, playerProfileSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { revokeSession } from '../auth/sessions.js';
import { forbidden } from '../errors.js';
import { loadProfile } from './profile.js';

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

  app.post(
    '/me/logout',
    {
      preHandler: requireSession,
      // Quitter l'appareil ne retire pas le joueur de la partie (membre ≠ connecté).
      schema: { tags: ['joueur'], summary: 'Révoquer la session de cet appareil', security, response: { 204: z.null() } },
    },
    async (req, reply) => {
      await revokeSession(app.db, req.principal!.sessionId);
      return reply.code(204).send(null);
    },
  );
};
