import { and, eq, inArray, ne } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accountSchema, apiErrorSchema, deleteAccountSchema, loginSchema, registerSchema, sessionResponseSchema } from '@bse/shared';
import { accounts, gameOrgas } from '../db/schema.js';
import { deleteGames } from '../games/purge.js';
import { HttpError, unauthenticated } from '../errors.js';
import { DUMMY_HASH, hashPassword, verifyPassword } from './password.js';
import { createAccountSession, revokeSession } from './sessions.js';
import { requireAccount } from './guard.js';

const toAccount = (a: typeof accounts.$inferSelect) => ({
  id: a.id,
  email: a.email,
  displayName: a.displayName,
  role: a.role,
});

// Débit limité sur l'authentification : 10 essais par minute et par IP (§9).
// Par IP, quoi que dise l'en-tête Authorization : un jeton bidon ne doit pas ouvrir un nouveau compteur.
const authRateLimit = { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => `ip:${req.ip}` } };

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/auth/register',
    {
      config: authRateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Créer un compte organisateur',
        body: registerSchema,
        response: { 201: sessionResponseSchema, 409: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const { email, password, displayName } = req.body;
      const role = app.config.SUPERADMIN_EMAIL && email === app.config.SUPERADMIN_EMAIL ? 'superadmin' : 'orga';
      const inserted = await app.db
        .insert(accounts)
        .values({ email, displayName, role, passwordHash: await hashPassword(password) })
        .onConflictDoNothing({ target: accounts.email })
        .returning();
      const account = inserted[0];
      if (!account) throw new HttpError(409, 'EMAIL_TAKEN', 'Un compte existe déjà avec cet e-mail.');
      const token = await createAccountSession(app.db, account.id);
      return reply.code(201).send({ token, account: toAccount(account) });
    },
  );

  app.post(
    '/auth/login',
    {
      config: authRateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Se connecter (organisateur)',
        body: loginSchema,
        response: { 200: sessionResponseSchema, 401: apiErrorSchema },
      },
    },
    async (req) => {
      const { email, password } = req.body;
      const [account] = await app.db.select().from(accounts).where(eq(accounts.email, email)).limit(1);
      const ok = await verifyPassword(account?.passwordHash ?? DUMMY_HASH, password);
      if (!account || !ok) throw new HttpError(401, 'BAD_CREDENTIALS', 'E-mail ou mot de passe incorrect.');
      const token = await createAccountSession(app.db, account.id);
      return { token, account: toAccount(account) };
    },
  );

  app.get(
    '/auth/me',
    {
      preHandler: requireAccount,
      schema: {
        tags: ['auth'],
        summary: 'Compte de la session courante',
        security: [{ bearer: [] }],
        response: { 200: accountSchema, 401: apiErrorSchema },
      },
    },
    async (req) => {
      const p = req.principal;
      if (p?.kind !== 'account') throw unauthenticated();
      const [account] = await app.db.select().from(accounts).where(eq(accounts.id, p.accountId)).limit(1);
      if (!account) throw unauthenticated();
      return toAccount(account);
    },
  );

  app.delete(
    '/auth/me',
    {
      preHandler: requireAccount,
      config: authRateLimit,
      schema: {
        tags: ['auth'],
        summary: 'Supprimer son compte organisateur (règle Apple 5.1.1(v), D108)',
        description:
          "Confirmée par le mot de passe. Les parties dont le compte est le seul orga sont effacées avec toutes leurs données ; celles qui ont d'autres orgas leur restent. Terrains, QR de drapeaux, sessions et clés API du compte sont supprimés.",
        security: [{ bearer: [] }],
        body: deleteAccountSchema,
        response: { 204: z.null(), 401: apiErrorSchema },
      },
    },
    async (req, reply) => {
      const p = req.principal;
      if (p?.kind !== 'account') throw unauthenticated();
      const [account] = await app.db.select().from(accounts).where(eq(accounts.id, p.accountId)).limit(1);
      if (!account) throw unauthenticated();
      if (!(await verifyPassword(account.passwordHash, req.body.password))) {
        throw new HttpError(401, 'BAD_CREDENTIALS', 'Mot de passe incorrect.');
      }
      const mine = (await app.db.select({ id: gameOrgas.gameId }).from(gameOrgas).where(eq(gameOrgas.accountId, account.id))).map((r) => r.id);
      const shared = mine.length
        ? new Set(
            (await app.db.select({ id: gameOrgas.gameId }).from(gameOrgas).where(and(inArray(gameOrgas.gameId, mine), ne(gameOrgas.accountId, account.id)))).map((r) => r.id),
          )
        : new Set<string>();
      await deleteGames(app, mine.filter((id) => !shared.has(id)));
      // Le reste part en cascade (sessions, terrains, QR, liens d'orga) ou perd son auteur (set null).
      await app.db.delete(accounts).where(eq(accounts.id, account.id));
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/logout',
    {
      preHandler: requireAccount,
      schema: { tags: ['auth'], summary: 'Révoquer la session courante', security: [{ bearer: [] }], response: { 204: z.null() } },
    },
    async (req, reply) => {
      if (req.principal) await revokeSession(app.db, req.principal.sessionId);
      return reply.code(204).send(null);
    },
  );
};
