import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';

export const SUPERADMIN = 'chef@bse.test';

export async function testApp(env: Record<string, string> = {}) {
  const url = new URL(process.env.DATABASE_URL ?? 'postgres://bse:bse@localhost:5433/bse');
  url.pathname = '/bse_test';
  const config = loadConfig({
    DATABASE_URL: url.toString(),
    SUPERADMIN_EMAIL: SUPERADMIN,
    INVITE_SECRET: 'x'.repeat(40),
    LOG_LEVEL: 'silent',
    WEBHOOK_ALLOW_PRIVATE: 'true',
    // Chaque test démarre son propre MQTT s'il en a besoin ; pas de MediaMTX en test.
    MQTT_PORT: '0',
    MEDIAMTX_API_URL: 'http://127.0.0.1:9',
    MEDIAMTX_HLS_URL: 'http://127.0.0.1:9',
    // BravoSierraMortar : jamais la vraie base en test.
    BSM_DB_URL: 'http://127.0.0.1:9',
    ...env,
  });
  const app = await buildApp(config, { logger: false });
  await app.ready();
  return app;
}

let counter = 0;
export const uniqueEmail = () => `orga${Date.now()}-${counter++}@bse.test`;

import type { FastifyInstance } from 'fastify';

export type Headers = { authorization: string };

/** Crée un orga et renvoie ses en-têtes d'authentification. */
export async function newOrga(app: FastifyInstance): Promise<Headers> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: uniqueEmail(), password: 'motdepasse-solide', displayName: 'Orga' },
  });
  return { authorization: `Bearer ${res.json().token}` };
}

/** Partie ouverte aux inscriptions, avec deux équipes. */
export async function openGameWithTeams(app: FastifyInstance, orga: Headers) {
  const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Opération Test' } })).json();
  const blue = (await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/teams`, headers: orga, payload: { name: 'Bleus', color: '#2255ff' } })).json();
  const red = (await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/teams`, headers: orga, payload: { name: 'Rouges', color: '#ff2222' } })).json();
  await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/status`, headers: orga, payload: { status: 'open' } });
  return { gameId: game.id as string, blueId: blue.id as string, redId: red.id as string };
}

export async function createInvite(app: FastifyInstance, headers: Headers, gameId: string, body: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/invites`, headers, payload: body });
}

/** Rejoint avec un jeton ; renvoie les en-têtes du joueur. */
export async function join(app: FastifyInstance, token: string, nickname = 'Joueur') {
  const res = await app.inject({ method: 'POST', url: `/api/v1/invites/${token}/accept`, payload: { nickname } });
  return { res, headers: res.statusCode === 200 ? { authorization: `Bearer ${res.json().token}` } : null };
}

/**
 * Un tour de boucle à l'heure voulue. La vraie boucle du serveur tourne aussi : si elle est en plein tour, `tick` ne fait
 * rien et le test échoue au hasard. On attend donc qu'elle ait fini.
 */
export async function runTick(service: { tick(now?: number): Promise<void> }, now?: number) {
  const busy = () => (service as unknown as { ticking: boolean }).ticking;
  while (busy()) await new Promise((r) => setTimeout(r, 1));
  await service.tick(now);
}
