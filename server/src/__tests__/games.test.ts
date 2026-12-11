import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let orga: Headers;
beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(async () => {
  await app.close();
});

const post = (url: string, headers: Headers, payload?: object) => app.inject({ method: 'POST', url: `/api/v1${url}`, headers, payload });

describe('parties (§3.1)', () => {
  it('créer une partie la met en brouillon, avec les grades par défaut', async () => {
    const res = await post('/games', orga, { name: 'Opé Nuit' });
    expect(res.statusCode).toBe(201);
    expect(res.json().status).toBe('draft');
    const ranks = await app.inject({ method: 'GET', url: `/api/v1/games/${res.json().id}/ranks`, headers: orga });
    expect(ranks.json().map((r: { level: number }) => r.level)).toEqual([2, 3, 4, 5]);
  });

  it('un orga ne voit pas la partie d\'un autre (404, pas 403)', async () => {
    const other = await newOrga(app);
    const { gameId } = await openGameWithTeams(app, other);
    const res = await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}`, headers: orga });
    expect(res.statusCode).toBe(404);
    const list = await app.inject({ method: 'GET', url: '/api/v1/games', headers: orga });
    expect(list.json().some((g: { id: string }) => g.id === gameId)).toBe(false);
  });

  it('enregistre l\'emprise du terrain en GeoJSON', async () => {
    const { gameId } = await openGameWithTeams(app, orga);
    const bounds = { type: 'Polygon', coordinates: [[[1, 47], [1.01, 47], [1.01, 47.01], [1, 47.01], [1, 47]]] };
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/games/${gameId}`, headers: orga, payload: { bounds, defaultBasemap: 'ign-ortho' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().bounds).toEqual(bounds);
    expect(res.json().defaultBasemap).toBe('ign-ortho');
  });

  it('refuse une transition interdite', async () => {
    const { gameId } = await openGameWithTeams(app, orga);
    const res = await post(`/games/${gameId}/status`, orga, { status: 'ended' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('BAD_TRANSITION');
  });

  it('une partie archivée reste lisible mais n\'est plus modifiable', async () => {
    const { gameId } = await openGameWithTeams(app, orga);
    for (const status of ['running', 'ended', 'archived']) await post(`/games/${gameId}/status`, orga, { status });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}`, headers: orga })).json().status).toBe('archived');
    const res = await post(`/games/${gameId}/teams`, orga, { name: 'Verts' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('GAME_ARCHIVED');
  });

  it('renomme les grades', async () => {
    const { gameId } = await openGameWithTeams(app, orga);
    const res = await app.inject({ method: 'PUT', url: `/api/v1/games/${gameId}/ranks`, headers: orga, payload: [{ level: 2, label: 'Général' }] });
    expect(res.json()[0]).toEqual({ level: 2, label: 'Général' });
  });

  it('une unité ne peut pas avoir un parent d\'une autre équipe', async () => {
    const { gameId, blueId, redId } = await openGameWithTeams(app, orga);
    const parent = (await post(`/games/${gameId}/units`, orga, { teamId: blueId, name: 'Section 1', kind: 'section' })).json();
    const res = await post(`/games/${gameId}/units`, orga, { teamId: redId, name: 'Groupe X', parentId: parent.id });
    expect(res.statusCode).toBe(400);
  });
});

describe('zoom de repli en escouades (§4.4)', () => {
  it('se règle par partie et apparaît dans la situation en direct', async () => {
    const orga = await newOrga(app);
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Repli' } })).json();
    expect(game.aggregationZoom).toBe(15);
    const res = await app.inject({ method: 'PATCH', url: `/api/v1/games/${game.id}`, headers: orga, payload: { aggregationZoom: 13.5 } });
    expect(res.json().aggregationZoom).toBe(13.5);
    const live = await app.inject({ method: 'GET', url: `/api/v1/games/${game.id}/live`, headers: orga });
    expect(live.json().aggregationZoom).toBe(13.5);
  });
});
