import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect } from 'socket.io-client';
import { newOrga, openGameWithTeams, testApp, uniqueEmail, type Headers } from './helpers.js';
import { apiKey, superadmin } from './helpers-admin.js';

let app: FastifyInstance;
let base: string;
let admin: Headers;

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  admin = await superadmin(app);
});
afterAll(() => app.close());

/** Orga avec son adresse (pour lui attribuer une clé) et une partie. */
async function orgaWithGame() {
  const email = uniqueEmail();
  const res = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { email, password: 'motdepasse-solide', displayName: 'Orga' } });
  const headers = { authorization: `Bearer ${res.json().token}` };
  return { email, headers, ...(await openGameWithTeams(app, headers)) };
}

describe('clés API (§10)', () => {
  it('seul le super-admin crée, liste et révoque ; la clé n\'est donnée qu\'une fois', async () => {
    const o = await orgaWithGame();
    const denied = await app.inject({ method: 'POST', url: '/api/v1/admin/api-keys', headers: o.headers, payload: { name: 'App', scopes: ['games:read'] } });
    expect(denied.statusCode).toBe(403);
    const k = await apiKey(app, admin, { name: 'App comms', ownerEmail: o.email, scopes: ['games:read'] });
    expect(k.secret.startsWith('bse_')).toBe(true);
    const list = (await app.inject({ method: 'GET', url: '/api/v1/admin/api-keys', headers: admin })).json();
    const listed = list.find((x: { id: string }) => x.id === k.id);
    expect(listed).toMatchObject({ ownerEmail: o.email, scopes: ['games:read'], revokedAt: null });
    expect(JSON.stringify(list)).not.toContain(k.secret);

    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${o.gameId}`, headers: k.headers })).statusCode).toBe(200);
    await app.inject({ method: 'DELETE', url: `/api/v1/admin/api-keys/${k.id}`, headers: admin });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${o.gameId}`, headers: k.headers })).statusCode).toBe(401);
  });

  it('droits : lecture sans écriture, routes non ouvertes refusées, jamais d\'administration', async () => {
    const o = await orgaWithGame();
    const k = await apiKey(app, admin, { name: 'Lecture', ownerEmail: o.email, scopes: ['games:read', 'objects:read'] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${o.gameId}/teams`, headers: k.headers })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${o.gameId}/objects`, headers: k.headers })).statusCode).toBe(200);
    const write = await app.inject({ method: 'POST', url: `/api/v1/games/${o.gameId}/teams`, headers: k.headers, payload: { name: 'Verts', color: '#00ff00' } });
    expect(write.statusCode).toBe(403);
    expect(write.json().error.code).toBe('API_SCOPE');
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${o.gameId}/messages`, headers: k.headers })).json().error.code).toBe('API_SCOPE');
    expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: k.headers })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/api-keys', headers: k.headers })).statusCode).toBe(403);
  });

  it('la clé agit au nom de son compte : pas les parties des autres, même créée par le super-admin', async () => {
    const o = await orgaWithGame();
    const other = await openGameWithTeams(app, await newOrga(app));
    const k = await apiKey(app, admin, { name: 'Mine', ownerEmail: o.email, scopes: ['games:read'] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${other.gameId}`, headers: k.headers })).statusCode).toBe(404);
    // Clé au nom du super-admin : pas ses pouvoirs de super-admin.
    const own = await apiKey(app, admin, { name: 'Admin', scopes: ['games:read'] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${other.gameId}`, headers: own.headers })).statusCode).toBe(404);
  });

  it('restreinte à une partie : les autres du même compte lui sont invisibles', async () => {
    const o = await orgaWithGame();
    const second = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: o.headers, payload: { name: 'Autre partie' } })).json();
    const k = await apiKey(app, admin, { name: 'Une seule', ownerEmail: o.email, scopes: ['games:read'], gameIds: [o.gameId] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${second.id}`, headers: k.headers })).statusCode).toBe(404);
    const list = (await app.inject({ method: 'GET', url: '/api/v1/games', headers: k.headers })).json();
    expect(list.map((g: { id: string }) => g.id)).toEqual([o.gameId]);
  });

  it('temps réel : il faut « live:read »', async () => {
    const o = await orgaWithGame();
    const without = await apiKey(app, admin, { name: 'Sans live', ownerEmail: o.email, scopes: ['games:read'] });
    const withLive = await apiKey(app, admin, { name: 'Live', ownerEmail: o.email, scopes: ['live:read'] });
    const attempt = (secret: string) =>
      new Promise<string>((resolve) => {
        const s = connect(base, { path: '/realtime', auth: { token: secret }, transports: ['websocket'], reconnection: false });
        s.on('connect_error', (e) => (s.close(), resolve(e.message)));
        s.on('hello', () =>
          s.emit('orga:watch', { gameId: o.gameId }, (res: { ok: boolean }) => {
            s.close();
            resolve(res.ok ? 'watching' : 'refused');
          }),
        );
      });
    expect(await attempt(without.secret)).toBe('API_SCOPE');
    expect(await attempt(withLive.secret)).toBe('watching');
  });

  it('une intégration lit zones, perks, live, journal et messages avec les bons droits', async () => {
    const o = await orgaWithGame();
    const all = await apiKey(app, admin, { name: 'Tout', ownerEmail: o.email, scopes: ['games:read', 'games:write', 'live:read', 'objects:read', 'messages:read'] });
    for (const url of [`/api/v1/games/${o.gameId}/zones`, `/api/v1/games/${o.gameId}/perks`, `/api/v1/games/${o.gameId}/live`, `/api/v1/games/${o.gameId}/journal`, `/api/v1/games/${o.gameId}/messages`]) {
      expect((await app.inject({ method: 'GET', url, headers: all.headers })).statusCode, url).toBe(200);
    }
  });
});
