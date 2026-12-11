import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { REPLAY_CHUNK_MAX_MS, REPLAY_FILE_FORMAT, apiErrorSchema, replayChunkSchema, replayFileSchema, replayMetaSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema };
/** Au-delà, l'export complet demanderait trop de mémoire : on le refuse. */
const EXPORT_MAX_HOURS = 24;

/** Replay de partie (§3.8), réservé aux orgas. */
export const replayRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/replay',
    {
      preHandler: requireSession,
      schema: {
        tags: ['replay'],
        summary: 'Métadonnées du replay : joueurs, journal, versions des objets et des zones, perks, chat',
        description: 'Les positions se chargent à part, par tranches (`/replay/positions`).',
        security,
        params: gameParams,
        response: { 200: replayMetaSchema, ...errors },
      },
    },
    async (req) => app.replay.meta(await requireGameOrga(app.db, req.principal, req.params.gameId)),
  );

  app.get(
    '/games/:gameId/replay/positions',
    {
      preHandler: requireSession,
      schema: {
        tags: ['replay'],
        summary: 'Positions d\'une tranche de temps (2 h au plus)',
        description: 'Par joueur, points `[instant ms, lon, lat, cap]` triés, précédés du dernier point d\'avant la tranche.',
        security,
        params: gameParams,
        querystring: z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }),
        response: { 200: replayChunkSchema, ...errors },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const from = new Date(req.query.from);
      const to = new Date(req.query.to);
      if (to <= from || to.getTime() - from.getTime() > REPLAY_CHUNK_MAX_MS) throw new HttpError(400, 'VALIDATION', 'Tranche invalide (2 h au plus).');
      return app.replay.chunk(game.id, from, to);
    },
  );

  app.get(
    '/games/:gameId/replay/export',
    {
      preHandler: requireSession,
      schema: {
        tags: ['replay'],
        summary: 'Exporter le replay complet (fichier JSON à archiver ou rouvrir dans la console)',
        security,
        params: gameParams,
        response: { 200: replayFileSchema, ...errors },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const meta = await app.replay.meta(game);
      const from = new Date(meta.from);
      const to = new Date(Date.parse(meta.to) + 1);
      if (to.getTime() - from.getTime() > EXPORT_MAX_HOURS * 3600_000) throw new HttpError(400, 'VALIDATION', `Partie trop longue pour un export unique (${EXPORT_MAX_HOURS} h au plus).`);
      const chunk = await app.replay.chunk(game.id, from, to);
      const name = `${game.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'partie'}.replay.json`;
      reply.header('content-disposition', `attachment; filename="${name}"`);
      return { format: REPLAY_FILE_FORMAT as typeof REPLAY_FILE_FORMAT, version: 1 as const, exportedAt: new Date().toISOString(), meta, tracks: chunk.tracks };
    },
  );
};
