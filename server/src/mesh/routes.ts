import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { apiErrorSchema, meshKeySchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { teams } from '../db/schema.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });

/**
 * Relais Meshtastic (D73) : la clé qui chiffre les trames radio de l'équipe.
 * Réservée aux joueurs, chacun ne reçoit que celle de son équipe ; fermée aux
 * clés API (tag hors de `TAG_RESOURCE`).
 */
export const meshRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/mesh-key',
    {
      preHandler: requireSession,
      schema: {
        tags: ['meshtastic'],
        summary: 'Clé du maillage Meshtastic de mon équipe (joueur)',
        description: 'Chiffre positions et statuts échangés par radio LoRa quand le réseau manque : un adversaire sur le même maillage ne les lit pas.',
        security,
        params: gameParams,
        response: { 200: meshKeySchema, 403: apiErrorSchema, 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      if (actor.kind !== 'member' || !actor.teamId) throw new HttpError(403, 'FORBIDDEN', 'Réservé aux joueurs d\'une équipe.');
      const [team] = await app.db.select({ key: teams.meshKey }).from(teams).where(eq(teams.id, actor.teamId));
      if (team?.key) return { teamId: actor.teamId, key: team.key };
      // Première demande : on la crée (sans écraser une clé créée au même instant par un équipier).
      await app.db.update(teams).set({ meshKey: randomBytes(16).toString('base64') }).where(and(eq(teams.id, actor.teamId), isNull(teams.meshKey)));
      const [created] = await app.db.select({ key: teams.meshKey }).from(teams).where(eq(teams.id, actor.teamId));
      return { teamId: actor.teamId, key: created!.key! };
    },
  );
};
