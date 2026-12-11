import type { FastifyReply, FastifyRequest } from 'fastify';
import { unauthenticated, forbidden } from '../errors.js';
import { resolveToken, type Principal } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, value] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' && value ? value : null;
}

/** preHandler : exige une session valide (orga ou joueur). */
export async function requireSession(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const token = bearerToken(req.headers.authorization);
  const principal = token ? await resolveToken(req.server.db, token) : null;
  if (!principal) throw unauthenticated();
  req.principal = principal;
}

/** preHandler : exige un compte orga ou super-admin. */
export async function requireAccount(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireSession(req, reply);
  if (req.principal?.kind !== 'account') throw forbidden('Réservé aux organisateurs.');
}
