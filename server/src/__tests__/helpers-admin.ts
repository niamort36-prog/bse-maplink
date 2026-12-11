import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { accounts } from '../db/schema.js';
import { uniqueEmail, type Headers } from './helpers.js';

/**
 * Session super-admin : un compte neuf promu en base. On ne touche pas à
 * SUPERADMIN_EMAIL, dont l'inscription est testée par ailleurs.
 */
export async function superadmin(app: FastifyInstance): Promise<Headers> {
  const email = uniqueEmail();
  const creds = { email, password: 'motdepasse-solide' };
  await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { ...creds, displayName: 'Chef' } });
  await app.db.update(accounts).set({ role: 'superadmin' }).where(eq(accounts.email, email));
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: creds });
  return { authorization: `Bearer ${res.json().token}` };
}

/** Crée une clé API et renvoie ses en-têtes. */
export async function apiKey(app: FastifyInstance, admin: Headers, body: Record<string, unknown>) {
  const res = await app.inject({ method: 'POST', url: '/api/v1/admin/api-keys', headers: admin, payload: body });
  if (res.statusCode !== 201) throw new Error(res.body);
  const { apiKey: key, secret } = res.json();
  return { id: key.id as string, headers: { authorization: `Bearer ${secret}` } as Headers, secret: secret as string };
}
