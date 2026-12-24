import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
let app: FastifyInstance;
let orga: Headers;
beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(() => app.close());

it('photo de partie (D118) : posée, vue des seuls orgas, retirée ; la liste compte équipes et joueurs', async () => {
  const { gameId, blueId } = await openGameWithTeams(app, orga);
  const url = `/api/v1/games/${gameId}/cover`;
  const item = async () => (await app.inject({ url: '/api/v1/games?scope=mine', headers: orga })).json().find((g: { id: string }) => g.id === gameId);
  expect(await item()).toMatchObject({ coverAt: null, teamCount: 2, playerCount: 0 });

  const token = (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json().token as string;
  const player = (await join(app, token, 'Bleu')).headers!;
  const put = (headers: Headers, image: string) => app.inject({ method: 'PUT', url, headers, payload: { image } });
  expect((await put(orga, Buffer.from('pas une image du tout').toString('base64'))).statusCode).toBe(400);
  expect((await put(await newOrga(app), PNG)).statusCode).toBe(404);
  expect((await put(player, PNG)).statusCode).toBeGreaterThanOrEqual(400);
  expect((await put(orga, PNG)).statusCode).toBe(204);
  expect((await put(orga, PNG)).statusCode).toBe(204);

  const after = await item();
  expect(after.playerCount).toBe(1);
  expect(Math.abs(Date.now() - Date.parse(after.coverAt))).toBeLessThan(60_000);
  const img = await app.inject({ url, headers: orga });
  expect([img.statusCode, img.headers['content-type'], img.rawPayload.toString('base64')]).toEqual([200, 'image/png', PNG]);
  expect((await app.inject({ url, headers: player })).statusCode).toBeGreaterThanOrEqual(400);

  expect((await app.inject({ method: 'DELETE', url, headers: orga })).statusCode).toBe(204);
  expect((await app.inject({ url, headers: orga })).statusCode).toBe(404);
});

it('renommer une équipe garde sa couleur ; déplacer un marqueur garde son étiquette et son partage (D118)', async () => {
  const { gameId, blueId } = await openGameWithTeams(app, orga);
  const base = `/api/v1/games/${gameId}`;
  await app.inject({ method: 'PATCH', url: `${base}/teams/${blueId}`, headers: orga, payload: { color: '#2255FF' } });
  const team = (await app.inject({ method: 'PATCH', url: `${base}/teams/${blueId}`, headers: orga, payload: { name: 'Bleus' } })).json();
  expect(team).toMatchObject({ name: 'Bleus', color: '#2255FF' });

  const id = randomUUID();
  const made = await app.inject({ method: 'POST', url: `${base}/objects`, headers: orga, payload: { id, kind: 'marker', geometry: { type: 'Point', coordinates: [1, 43] }, style: { color: '#FF0000' }, label: 'QG', comment: 'Tente', shareScope: 'self' } });
  expect(made.statusCode, made.body).toBe(200);
  const moved = await app.inject({ method: 'PATCH', url: `${base}/objects/${id}`, headers: orga, payload: { geometry: { type: 'Point', coordinates: [1.001, 43] } } });
  expect(moved.json()).toMatchObject({ label: 'QG', comment: 'Tente', shareScope: made.json().shareScope, teamId: made.json().teamId });
});
