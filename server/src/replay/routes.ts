import { Readable } from 'node:stream';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { REPLAY_CHUNK_MAX_MS, REPLAY_FILE_FORMAT, apiErrorSchema, canTrimReplay, replayChunkSchema, replayFileSchema, replayMetaSchema, replayTrimSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { requireGameOrga } from '../access/games.js';
import { conflict, HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema };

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
        querystring: z.object({ full: z.enum(['1']).optional().describe('Tout l\'enregistrement, sans la découpe de l\'orga') }),
        response: { 200: replayMetaSchema, ...errors },
      },
    },
    async (req) => app.replay.meta(await requireGameOrga(app.db, req.principal, req.params.gameId), req.query.full === '1'),
  );

  app.put(
    '/games/:gameId/replay/trim',
    {
      preHandler: requireSession,
      schema: {
        tags: ['replay'],
        summary: 'Recouper le replay d\'une partie finie (début et fin à garder, null = tout)',
        description: 'Rien n\'est effacé : l\'enregistrement entier reste lisible avec `?full=1`, et la découpe se change ou s\'enlève.',
        security,
        params: gameParams,
        body: z.object({ trim: replayTrimSchema.nullable() }),
        response: { 204: z.null(), ...errors, 409: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      if (!canTrimReplay(game.status)) throw conflict('Le replay se recoupe une fois la partie terminée.');
      await app.replay.setTrim(game.id, req.body.trim);
      return reply.code(204).send(null);
    },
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
      const name = `${game.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'partie'}.replay.json`;
      reply.header('content-disposition', `attachment; filename="${name}"`);
      reply.type('application/json; charset=utf-8');
      // Écrit joueur par joueur : une partie de 72 h ne tient pas d'un bloc en mémoire (D124).
      const file = async function* () {
        yield `${JSON.stringify({ format: REPLAY_FILE_FORMAT, version: 1, exportedAt: new Date().toISOString(), meta }).slice(0, -1)},"tracks":{`;
        let first = true;
        for (const m of meta.members) {
          const track = (await app.replay.chunk(game.id, from, to, m.membershipId)).tracks[m.membershipId];
          if (!track) continue;
          yield `${first ? '' : ','}${JSON.stringify(m.membershipId)}:${JSON.stringify(track)}`;
          first = false;
        }
        yield '}}';
      };
      return reply.send(Readable.from(file()) as never);
    },
  );
};
