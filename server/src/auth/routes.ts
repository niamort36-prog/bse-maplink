import { eq } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { accountSchema, apiErrorSchema, loginSchema, registerSchema, sessionResponseSchema } from '@bse/shared';
import { accounts } from '../db/schema.js';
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
