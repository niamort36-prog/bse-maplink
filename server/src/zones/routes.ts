import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, journalEntrySchema, zoneInputSchema,
  zonesFromGeoJson, zonePatchSchema, zoneSchema } from '@bse/shared';
import { requireSession } from '../auth/guard.js';
import { actorFor } from '../access/actor.js';
import { requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';

const security = [{ bearer: [] }];
const gameParams = z.object({ gameId: z.uuid() });
const zoneParams = gameParams.extend({ zoneId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Zones et géofences (§3.3) : lecture filtrée pour tous, écriture par l'orga ; journal (§3.7). */
export const zoneRoutes: FastifyPluginAsyncZod = async (app) => {
  async function writableGame(principal: Parameters<typeof requireGameOrga>[1], gameId: string) {
    const game = await requireGameOrga(app.db, principal, gameId);
    if (game.status === 'ended' || game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée : zones figées.');
  }

  app.get(
    '/games/:gameId/zones',
    {
      preHandler: requireSession,
      schema: {
        tags: ['zones'],
        summary: 'Zones visibles par l\'appelant',
        description: 'Un joueur ne reçoit que les zones visibles par son équipe, sans leurs déclencheurs.',
        security,
        params: gameParams,
        response: { 200: z.array(zoneSchema), 404: apiErrorSchema },
      },
    },
    async (req) => {
      const { actor } = await actorFor(app.db, req.principal!, req.params.gameId, { read: true });
      return app.zones.list(req.params.gameId, actor.kind === 'orga' ? actor : { kind: 'member', teamId: actor.teamId });
    },
  );

  app.post(
    '/games/:gameId/zones',
    { preHandler: requireSession, schema: { tags: ['zones'], summary: 'Créer une zone (orga)', security, params: gameParams, body: zoneInputSchema, response: { 201: zoneSchema, ...errors } } },
    async (req, reply) => {
      await writableGame(req.principal, req.params.gameId);
      return reply.code(201).send(await app.zones.create(req.params.gameId, req.body));
    },
  );

  app.post(
    '/games/:gameId/zones/import',
    {
      preHandler: requireSession,
      bodyLimit: 5 * 1024 * 1024,
      schema: {
        tags: ['zones'],
        summary: 'Importer des zones depuis un GeoJSON (orga)',
        description:
          'Polygones → zones, lignes → lignes ; nom et couleur lus dans `name` et `stroke`. Points et géométries multiples ignorés. 200 zones au plus. `visibility` et `teamIds` (séparés par des virgules) règlent qui voit les zones importées.',
        security,
        params: gameParams,
        querystring: z.object({ visibility: z.enum(['all', 'teams', 'orga']).default('all'), teamIds: z.string().max(800).optional() }),
        body: z.object({ type: z.literal('FeatureCollection'), features: z.array(z.record(z.string(), z.unknown())).max(5_000) }),
        response: { 200: z.object({ created: z.number().int(), skipped: z.number().int() }), ...errors },
      },
    },
    async (req) => {
      await writableGame(req.principal, req.params.gameId);
      const { zones: list, skipped } = zonesFromGeoJson(req.body as Parameters<typeof zonesFromGeoJson>[0]);
      let created = 0;
      let invalid = 0;
      for (const input of list) {
        const teamIds = req.query.visibility === 'teams' ? (req.query.teamIds ?? '').split(',').filter(Boolean) : [];
        const parsed = zoneInputSchema.safeParse({ ...input, visibility: { mode: req.query.visibility, teamIds } });
        if (!parsed.success) {
          invalid++;
          continue;
        }
        await app.zones.create(req.params.gameId, parsed.data);
        created++;
      }
      return { created, skipped: skipped + invalid };
    },
  );

  app.patch(
    '/games/:gameId/zones/:zoneId',
    { preHandler: requireSession, schema: { tags: ['zones'], summary: 'Modifier une zone : nom, type, forme, style, visibilité, déclencheurs (orga)', security, params: zoneParams, body: zonePatchSchema, response: { 200: zoneSchema, ...errors } } },
    async (req) => {
      await writableGame(req.principal, req.params.gameId);
      return app.zones.update(req.params.gameId, req.params.zoneId, req.body);
    },
  );

  app.delete(
    '/games/:gameId/zones/:zoneId',
    { preHandler: requireSession, schema: { tags: ['zones'], summary: 'Supprimer une zone (orga)', security, params: zoneParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await writableGame(req.principal, req.params.gameId);
      await app.zones.remove(req.params.gameId, req.params.zoneId);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/games/:gameId/journal',
    {
      preHandler: requireSession,
      schema: {
        tags: ['zones'],
        summary: 'Journal d\'événements de la partie (orga)',
        description: 'Entrées/sorties de zone, anomalies GPS, statuts, retraits… du plus récent au plus ancien.',
        security,
        params: gameParams,
        querystring: z.object({ before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }),
        response: { 200: z.array(journalEntrySchema), 404: apiErrorSchema },
      },
    },
    async (req) => {
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      return app.zones.journal(req.params.gameId, { before: req.query.before ? new Date(req.query.before) : undefined, limit: req.query.limit });
    },
  );
};
