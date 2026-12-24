import { Readable } from 'node:stream';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { REPLAY_CHUNK_MAX_MS, apiErrorSchema, canTrimReplay, playerGameSchema, replayChunkSchema, replayFileSchema, replayMetaSchema, replayTrimSchema } from '@bse/shared';
import type { FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { games } from '../db/schema.js';
import { bearerToken, requireSession } from '../auth/guard.js';
import { resolveFormer, type FormerPlayer } from '../auth/sessions.js';
import { loadGame, requireGameOrga } from '../access/games.js';
import { conflict, HttpError, unauthenticated } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema };

const chunkQuery = z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) });
function chunkSpan(q: z.infer<typeof chunkQuery>) {
  const from = new Date(q.from);
  const to = new Date(q.to);
  if (to <= from || to.getTime() - from.getTime() > REPLAY_CHUNK_MAX_MS) throw new HttpError(400, 'VALIDATION', 'Tranche invalide (2 h au plus).');
  return { from, to };
}

const fileName = (game: string) => `${game.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').slice(0, 60) || 'partie'}.replay.json`;

/** Le joueur de la session, même parti de la partie (D128). */
async function former(req: FastifyRequest): Promise<FormerPlayer> {
  const token = bearerToken(req.headers.authorization);
  const p = token ? await resolveFormer(req.server.db, token) : null;
  if (!p) throw unauthenticated();
  return p;
}

/** Replay de partie (§3.8) : tout pour les orgas, sa part pour un joueur une fois la partie finie (D128). */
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
        querystring: chunkQuery,
        response: { 200: replayChunkSchema, ...errors },
      },
    },
    async (req) => {
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      const { from, to } = chunkSpan(req.query);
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
      reply.header('content-disposition', `attachment; filename="${fileName(game.name)}"`);
      reply.type('application/json; charset=utf-8');
      return reply.send(Readable.from(app.replay.file(meta)) as never);
    },
  );

  /* ---------- Joueur (D128) ---------- */

  const playerErrors = { 401: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

  app.get(
    '/me/game',
    {
      schema: {
        tags: ['joueur'],
        summary: 'Où en est la partie de la session, même quittée : statut, fin, date d\'effacement',
        security,
        response: { 200: playerGameSchema, ...playerErrors },
      },
    },
    async (req) => {
      const p = await former(req);
      const [row] = await app.db.select({ kind: games.kind, expiresAt: games.expiresAt }).from(games).where(eq(games.id, p.gameId));
      const game = await loadGame(app.db, p.gameId);
      return { id: game.id, name: game.name, status: game.status, endedAt: game.endedAt, purgeAt: row?.kind === 'standard' ? game.purgeAt : (row?.expiresAt?.toISOString() ?? null) };
    },
  );

  app.get(
    '/me/replay',
    {
      schema: {
        tags: ['joueur'],
        summary: 'Replay de sa partie terminée : toutes les équipes, sans rien de l\'orga ; messages de son équipe seulement (même après l\'avoir quittée)',
        security,
        response: { 200: replayMetaSchema, ...playerErrors },
      },
    },
    async (req) => app.replay.playerMeta(await former(req)),
  );

  app.get(
    '/me/replay/positions',
    {
      schema: {
        tags: ['joueur'],
        summary: 'Positions de sa partie terminée pour une tranche de temps (2 h au plus)',
        security,
        querystring: chunkQuery,
        response: { 200: replayChunkSchema, 400: apiErrorSchema, ...playerErrors },
      },
    },
    async (req) => {
      const { from, to } = chunkSpan(req.query);
      return app.replay.playerChunk(await former(req), from, to);
    },
  );

  app.get(
    '/me/replay/export',
    {
      schema: { tags: ['joueur'], summary: 'Son replay complet, à garder sur l\'appareil', security, response: { 200: replayFileSchema, ...playerErrors } },
    },
    async (req, reply) => {
      const meta = await app.replay.playerMeta(await former(req));
      reply.header('content-disposition', `attachment; filename="${fileName(meta.game.name)}"`);
      reply.type('application/json; charset=utf-8');
      return reply.send(Readable.from(app.replay.file(meta)) as never);
    },
  );
};
