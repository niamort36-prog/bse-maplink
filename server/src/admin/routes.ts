import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { API_KEY_PREFIX, apiErrorSchema, apiKeySchema, createApiKeySchema, createdApiKeySchema, type ApiKey, type ApiScope } from '@bse/shared';
import { requireAccount } from '../auth/guard.js';
import { hashToken, newToken } from '../auth/tokens.js';
import { accounts, apiKeys } from '../db/schema.js';
import { forbidden, HttpError, notFound } from '../errors.js';
import type { FastifyReply, FastifyRequest } from 'fastify';

const security = [{ bearer: [] }];

/** Réservé au super-admin, jamais à une clé API (tag hors ressources). */
async function requireSuperadmin(req: FastifyRequest, reply: FastifyReply) {
  await requireAccount(req, reply);
  if (req.principal?.kind !== 'account' || req.principal.role !== 'superadmin' || req.principal.apiKey) throw forbidden('Réservé au super-admin.');
}

type Row = typeof apiKeys.$inferSelect & { ownerEmail: string };
const toApiKey = (r: Row): ApiKey => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  ownerEmail: r.ownerEmail,
  scopes: r.scopes as ApiScope[],
  gameIds: r.gameIds,
  createdAt: r.createdAt.toISOString(),
  lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
  revokedAt: r.revokedAt?.toISOString() ?? null,
});

/** Clés API des applications tierces (§10) : créées et révoquées par le super-admin. */
export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  const select = () =>
    app.db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        accountId: apiKeys.accountId,
        createdBy: apiKeys.createdBy,
        prefix: apiKeys.prefix,
        keyHash: apiKeys.keyHash,
        scopes: apiKeys.scopes,
        gameIds: apiKeys.gameIds,
        createdAt: apiKeys.createdAt,
        lastUsedAt: apiKeys.lastUsedAt,
        revokedAt: apiKeys.revokedAt,
        ownerEmail: accounts.email,
      })
      .from(apiKeys)
      .innerJoin(accounts, eq(accounts.id, apiKeys.accountId));

  app.get(
    '/admin/api-keys',
    {
      preHandler: requireSuperadmin,
      schema: { tags: ['administration'], summary: 'Lister les clés API (super-admin)', security, response: { 200: z.array(apiKeySchema), 403: apiErrorSchema } },
    },
    async () => (await select().orderBy(desc(apiKeys.createdAt))).map(toApiKey),
  );

  app.post(
    '/admin/api-keys',
    {
      preHandler: requireSuperadmin,
      schema: {
        tags: ['administration'],
        summary: 'Créer une clé API (super-admin)',
        description: 'La clé agit au nom du compte orga indiqué, sur ses parties seulement, avec les droits cochés. Elle n\'est renvoyée qu\'ici, une seule fois.',
        security,
        body: createApiKeySchema,
        response: { 201: createdApiKeySchema, 400: apiErrorSchema, 403: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const me = req.principal as { accountId: string };
      let ownerId = me.accountId;
      if (req.body.ownerEmail) {
        const [owner] = await app.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, req.body.ownerEmail.trim().toLowerCase()));
        if (!owner) throw new HttpError(400, 'VALIDATION', 'Aucun compte orga avec cette adresse.');
        ownerId = owner.id;
      }
      const secret = `${API_KEY_PREFIX}${newToken()}`;
      const [row] = await app.db
        .insert(apiKeys)
        .values({
          name: req.body.name,
          accountId: ownerId,
          createdBy: me.accountId,
          prefix: secret.slice(0, API_KEY_PREFIX.length + 6),
          keyHash: hashToken(secret),
          scopes: [...new Set(req.body.scopes)],
          gameIds: req.body.gameIds,
        })
        .returning({ id: apiKeys.id });
      const [created] = await select().where(eq(apiKeys.id, row!.id));
      return reply.code(201).send({ apiKey: toApiKey(created!), secret });
    },
  );

  app.delete(
    '/admin/api-keys/:keyId',
    {
      preHandler: requireSuperadmin,
      schema: {
        tags: ['administration'],
        summary: 'Révoquer une clé API (super-admin)',
        security,
        params: z.object({ keyId: z.uuid() }),
        response: { 204: z.null(), 403: apiErrorSchema, 404: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const done = await app.db
        .update(apiKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiKeys.id, req.params.keyId)))
        .returning({ id: apiKeys.id });
      if (done.length === 0) throw notFound('Clé introuvable.');
      return reply.code(204).send(null);
    },
  );
};
