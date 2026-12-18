import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { apiErrorSchema, applyTerrainResultSchema, applyTerrainSchema, importTerrainSchema, saveTerrainSchema, terrainSchema, terrainSummarySchema } from '@bse/shared';
import { requireAccount } from '../auth/guard.js';
import { assertMutable, requireGameOrga } from '../access/games.js';
import { HttpError } from '../errors.js';
import { TerrainService } from './service.js';

const security = [{ bearer: [] }];
const terrainParams = z.object({ terrainId: z.uuid() });
const gameParams = z.object({ gameId: z.uuid() });
const errors = { 400: apiErrorSchema, 403: apiErrorSchema, 404: apiErrorSchema, 409: apiErrorSchema };

/** Terrains enregistrés (D96) : au compte de l'orga, comme les QR de drapeaux. */
export const terrainRoutes: FastifyPluginAsyncZod = async (app) => {
  const account = (p: { kind: string; accountId?: string } | null) => {
    if (p?.kind !== 'account' || !p.accountId) throw new HttpError(403, 'FORBIDDEN', 'Réservé aux comptes orga.');
    return p.accountId;
  };

  app.get(
    '/terrains',
    { preHandler: requireAccount, schema: { tags: ['terrains'], summary: 'Mes terrains enregistrés', security, response: { 200: z.array(terrainSummarySchema) } } },
    async (req) => app.terrains.list(account(req.principal)),
  );

  app.get(
    '/terrains/:terrainId',
    { preHandler: requireAccount, schema: { tags: ['terrains'], summary: 'Un terrain avec son contenu (export JSON)', security, params: terrainParams, response: { 200: terrainSchema, ...errors } } },
    async (req) => app.terrains.get(account(req.principal), req.params.terrainId),
  );

  app.post(
    '/terrains',
    {
      preHandler: requireAccount,
      // Un terrain peut porter ses images superposées (D100).
      bodyLimit: 120 * 1024 * 1024,
      schema: { tags: ['terrains'], summary: 'Importer un terrain exporté', security, body: importTerrainSchema, response: { 201: terrainSummarySchema, ...errors } },
    },
    async (req, reply) => reply.code(201).send(await app.terrains.store(account(req.principal), req.body.name, TerrainService.check(req.body.data), null)),
  );

  app.delete(
    '/terrains/:terrainId',
    { preHandler: requireAccount, schema: { tags: ['terrains'], summary: 'Supprimer un terrain', security, params: terrainParams, response: { 204: z.null(), ...errors } } },
    async (req, reply) => {
      await app.terrains.remove(account(req.principal), req.params.terrainId);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/games/:gameId/terrains',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['terrains'],
        summary: 'Enregistrer la partie comme terrain (nouveau, ou par-dessus un terrain existant)',
        security,
        params: gameParams,
        body: saveTerrainSchema,
        response: { 201: terrainSummarySchema, ...errors },
      },
    },
    async (req, reply) => {
      const accountId = account(req.principal);
      await requireGameOrga(app.db, req.principal, req.params.gameId);
      const data = await app.terrains.snapshot(req.params.gameId);
      return reply.code(201).send(await app.terrains.store(accountId, req.body.name, data, req.body.terrainId));
    },
  );

  app.post(
    '/games/:gameId/terrain',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['terrains'],
        summary: 'Charger un terrain dans une partie en brouillon',
        security,
        params: gameParams,
        body: applyTerrainSchema,
        response: { 200: applyTerrainResultSchema, ...errors },
      },
    },
    async (req) => {
      const accountId = account(req.principal);
      const game = await requireGameOrga(app.db, req.principal, req.params.gameId);
      assertMutable(game);
      if (game.status !== 'draft') throw new HttpError(409, 'CONFLICT', 'Un terrain se charge dans une partie en brouillon.');
      const terrain = await app.terrains.get(accountId, req.body.terrainId);
      return app.terrains.apply(game.id, accountId, terrain.data);
    },
  );
};
