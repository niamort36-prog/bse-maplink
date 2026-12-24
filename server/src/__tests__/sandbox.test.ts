import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { games, positionHistory, positions } from '../db/schema.js';
import { purgeExpiredGames } from '../games/purge.js';
import { createInvite, join, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => {
  await app.close();
});

const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, headers: Headers, payload?: object) => app.inject({ method, url: `/api/v1${url}`, headers, payload });
const marker = (label: string) => ({ id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [1.23, 43.63] }, style: { iconKey: 'infantry' }, label });
const line = () => ({ id: randomUUID(), kind: 'line', geometry: { type: 'LineString', coordinates: [[1.23, 43.63], [1.24, 43.64]] }, style: {} });

async function sandbox() {
  const res = await app.inject({ method: 'POST', url: '/api/v1/sandboxes', payload: { nickname: 'Hôte' } });
  expect(res.statusCode).toBe(201);
  const { token, profile } = res.json();
  const host: Headers = { authorization: `Bearer ${token}` };
  const inv = await createInvite(app, host, profile.game.id, { teamId: profile.team.id, level: 5 });
  const guest = (await join(app, inv.json().token, 'Ami')).headers!;
  return { id: profile.game.id as string, profile, host, guest };
}

describe('sandbox (D125)', () => {
  it('s\'ouvre sans compte, pour 7 jours, et n\'accepte ni n\'enregistre aucune position', async () => {
    const { id, profile, guest } = await sandbox();
    expect(profile.game).toMatchObject({ sandbox: true, quick: true, name: 'Sandbox de Hôte' });
    expect((Date.parse(profile.game.expiresAt) - Date.now()) / 3600_000).toBeGreaterThan(24 * 7 - 1);
    expect((await call('POST', '/me/position', guest, { lon: 1.23, lat: 43.63 })).statusCode).toBe(409);
    expect(await app.db.select().from(positions).where(eq(positions.gameId, id))).toEqual([]);
    expect(await app.db.select().from(positionHistory).where(eq(positionHistory.gameId, id))).toEqual([]);
    expect((await call('GET', `/games/${id}/replay`, guest)).statusCode).toBeGreaterThanOrEqual(400);
    await purgeExpiredGames(app, new Date(Date.now() + 8 * 24 * 3600_000));
    expect(await app.db.select().from(games).where(eq(games.id, id))).toEqual([]);
  });

  it('tout le monde modifie le plan ; l\'hôte bloque des options, sauf pour lui', async () => {
    const { id, host, guest } = await sandbox();
    const g = `/games/${id}/objects`;
    const m = marker('PC');
    expect((await call('POST', g, host, m)).statusCode).toBe(200);
    expect((await call('PATCH', `${g}/${m.id}`, guest, { label: 'PC avancé' })).json().label).toBe('PC avancé');

    expect((await call('PUT', '/me/sandbox/rights', guest, { blocked: [] })).statusCode).toBe(403);
    expect((await call('PUT', '/me/sandbox/rights', host, { blocked: ['drawings', 'editOthers'] })).statusCode).toBe(204);
    expect((await call('GET', `/games/${id}/live`, guest)).json().disabledFeatures).toEqual(['drawings', 'editOthers']);
    expect((await call('POST', g, guest, line())).statusCode).toBe(403);
    expect((await call('POST', g, guest, marker('Mien'))).statusCode).toBe(200);
    expect((await call('DELETE', `${g}/${m.id}`, guest)).statusCode).toBe(403);
    expect((await call('POST', g, host, line())).statusCode).toBe(200);
  });

  it('charge un plan : ajouté par tous, remplacé par l\'hôte seulement, refusé si bloqué', async () => {
    const { id, host, guest } = await sandbox();
    const g = `/games/${id}/objects`;
    await call('POST', g, host, marker('Ancien'));
    const { id: _a, ...plan } = marker('Plan');
    const load = (h: Headers, body: object) => call('POST', '/me/sandbox/plan', h, body);
    expect((await load(guest, { objects: [plan, { kind: 'n\'importe quoi' }] })).json()).toEqual({ created: 1, skipped: 1 });
    expect((await call('GET', g, host)).json()).toHaveLength(2);
    expect((await load(guest, { objects: [plan], replace: true })).statusCode).toBe(403);
    // Un plan illisible ne vide pas la carte.
    expect((await load(host, { objects: [{ kind: 'x' }], replace: true })).json()).toEqual({ created: 0, skipped: 1 });
    expect((await call('GET', g, host)).json()).toHaveLength(2);
    expect((await load(host, { objects: [plan], replace: true })).json()).toEqual({ created: 1, skipped: 0 });
    expect((await call('GET', g, guest)).json().map((o: { label: string }) => o.label)).toEqual(['Plan']);
    await call('PUT', '/me/sandbox/rights', host, { blocked: ['plans'] });
    expect((await load(guest, { objects: [plan] })).statusCode).toBe(403);
  });

  it('une sortie rapide n\'a ni droits ni plans', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/v1/quick-games', payload: { nickname: 'Hôte' } });
    const h = { authorization: `Bearer ${res.json().token}` };
    expect(res.json().profile.game.sandbox).toBe(false);
    expect((await call('PUT', '/me/sandbox/rights', h, { blocked: [] })).statusCode).toBe(404);
    expect((await call('POST', '/me/sandbox/plan', h, { objects: [] })).statusCode).toBe(404);
  });
});
