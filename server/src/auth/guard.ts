import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiScope } from '@bse/shared';
import { HttpError, unauthenticated, forbidden, notFound } from '../errors.js';
import { resolveToken, type Principal } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
  interface FastifyContextConfig {
    /**
     * Droit qu'une clé API doit avoir pour cette route (§10). Déduit du tag et
     * de la méthode au branchement de la route (app.ts) ; null = fermée aux clés.
     */
    apiScope?: ApiScope | null;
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
  if (principal.kind === 'account' && principal.apiKey) {
    // Refus par défaut : une route que la clé n'a pas été autorisée à appeler reste fermée.
    const scope = req.routeOptions.config.apiScope ?? null;
    if (!scope || !principal.apiKey.scopes.includes(scope)) {
      throw new HttpError(403, 'API_SCOPE', scope ? `Cette clé API n'a pas le droit « ${scope} ».` : 'Route non ouverte aux clés API.');
    }
    const gameId = (req.params as { gameId?: string } | undefined)?.gameId;
    if (gameId && principal.apiKey.gameIds && !principal.apiKey.gameIds.includes(gameId)) throw notFound('Partie introuvable.');
  }
  req.principal = principal;
}

/** preHandler : exige un compte orga ou super-admin. */
export async function requireAccount(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  await requireSession(req, reply);
  if (req.principal?.kind !== 'account') throw forbidden('Réservé aux organisateurs.');
}
