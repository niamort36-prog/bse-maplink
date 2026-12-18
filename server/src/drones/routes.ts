import { Readable } from 'node:stream';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, createDroneSchema, droneSchema, droneSetupSchema, droneVideoSchema, pairCodeSchema, pairDroneSchema, pairResultSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const droneParams = gameParams.extend({ droneId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Adresse privée (réseau Docker, machine locale) : seule MediaMTX y lit la vidéo. */
export function isPrivateIp(ip: string): boolean {
  const v4 = ip.replace(/^::ffff:/, '');
  return (
    v4 === '127.0.0.1' ||
    ip === '::1' ||
    /^10\./.test(v4) ||
    /^192\.168\./.test(v4) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(v4) ||
    /^f[cd][0-9a-f]{2}:/i.test(ip)
  );
}

/** Fichiers HLS que l'on relaie : listes de lecture et segments. */
const HLS_FILE = /^[\w.-]+\.(m3u8|mp4|m4s|ts)$/;
const HLS_TYPES: Record<string, string> = { m3u8: 'application/vnd.apple.mpegurl', mp4: 'video/mp4', m4s: 'video/iso.segment', ts: 'video/mp2t' };

/** Drones (D65) : relier un drone à son équipe, sa position, sa vidéo en direct. */
export const droneRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/games/:gameId/drones',
    {
      preHandler: requireSession,
      schema: { tags: ['drones'], summary: 'Drones visibles : ceux de son équipe, tous pour l\'orga', security, params: gameParams, response: { 200: z.array(droneSchema), 404: apiErrorSchema } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.drones.list(req.params.gameId, actor);
    },
  );

  app.post(
    '/games/:gameId/drones',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { tags: ['drones'], summary: 'Relier un drone à son équipe (le joueur devient son pilote)', security, params: gameParams, body: createDroneSchema, response: { 200: droneSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.drones.create(req.params.gameId, actor, req.body);
    },
  );

  app.get(
    '/games/:gameId/drones/:droneId/setup',
    {
      preHandler: requireSession,
      schema: {
        tags: ['drones'],
        summary: 'Réglages du pilote : lien RTMP de la vidéo, disponibilité de DJI Pilot 2',
        description: 'Réservé au pilote et à l\'orga : le lien RTMP permet de diffuser à la place du drone.',
        security,
        params: droneParams,
        response: { 200: droneSetupSchema, ...errors },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.drones.setup(req.params.gameId, req.params.droneId, actor, req.hostname);
    },
  );

  app.post(
    '/games/:gameId/drones/:droneId/pair-code',
    {
      preHandler: requireSession,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { tags: ['drones'], summary: 'Code à 6 chiffres pour la radiocommande (DJI Pilot 2), valable 10 minutes', security, params: droneParams, response: { 200: pairCodeSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      return app.drones.pairCode(req.params.gameId, req.params.droneId, actor);
    },
  );

  app.delete(
    '/games/:gameId/drones/:droneId',
    {
      preHandler: requireSession,
      schema: { tags: ['drones'], summary: 'Retirer un drone (pilote ou orga)', security, params: droneParams, response: { 204: z.null(), ...errors } },
    },
    async (req, reply) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      await app.drones.remove(req.params.gameId, req.params.droneId, actor);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/games/:gameId/drones/:droneId/video',
    {
      preHandler: requireSession,
      schema: { tags: ['drones'], summary: 'Adresse HLS signée de la vidéo en direct (équipe du drone, orga)', security, params: droneParams, response: { 200: droneVideoSchema, ...errors } },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId);
      const { token, expiresAt } = await app.drones.videoToken(req.params.gameId, req.params.droneId, actor);
      return { hlsUrl: `/api/v1/video/${token}/index.m3u8`, expiresAt };
    },
  );

  /* ---------- Côté drone, sans session ---------- */

  app.post(
    '/drones/pair',
    {
      // Par adresse : un terrain partage une IP, mais 6 chiffres ne doivent pas se deviner en boucle.
      config: { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (req) => `pair:${req.ip}` } },
      schema: {
        tags: ['drones'],
        summary: 'Appairer une radiocommande DJI Pilot 2 avec le code affiché dans l\'app',
        description: 'Rend les identifiants MQTT (DJI Cloud API) de la radiocommande. Le code ne sert qu\'une fois.',
        body: pairDroneSchema,
        response: { 200: pairResultSchema, ...errors },
      },
    },
    async (req) => app.drones.pair(req.body.code, req.hostname),
  );

  // MediaMTX demande à l'API qui peut diffuser (authMethod: http). Pas une route publique documentée.
  app.post(
    '/media/auth',
    {
      config: { rateLimit: false },
      schema: {
        hide: true,
        body: z.object({ action: z.string(), path: z.string().default(''), ip: z.string().default('') }).loose(),
        response: { 200: z.null(), 401: z.null() },
      },
    },
    async (req, reply) => {
      const { action, path, ip } = req.body;
      const ok = action === 'publish' ? await app.drones.canPublish(path) : isPrivateIp(ip);
      return reply.code(ok ? 200 : 401).send(null);
    },
  );

  // Lecture HLS relayée : le jeton signé est dans le chemin, que les segments relatifs reprennent.
  app.get(
    '/video/:token/:file',
    { config: { rateLimit: false }, schema: { hide: true, params: z.object({ token: z.string().max(200), file: z.string().max(120) }) } },
    async (req, reply) => {
      const { token, file } = req.params;
      if (!HLS_FILE.test(file)) return reply.code(404).send(null);
      const path = await app.drones.pathForToken(token);
      if (!path) return reply.code(403).send(null);
      const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      let res: Response;
      try {
        // Les listes LL-HLS peuvent attendre le segment suivant : délai généreux.
        res = await fetch(`${app.config.MEDIAMTX_HLS_URL}/${path}/${file}${query}`, { signal: AbortSignal.timeout(20_000) });
      } catch {
        return reply.code(502).send(null);
      }
      if (!res.ok || !res.body) return reply.code(res.status === 404 ? 404 : 502).send(null);
      const ext = file.split('.').pop()!;
      return reply
        .header('cache-control', ext === 'm3u8' ? 'no-store' : 'private, max-age=60')
        .type(HLS_TYPES[ext] ?? 'application/octet-stream')
        .send(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream));
    },
  );
};
