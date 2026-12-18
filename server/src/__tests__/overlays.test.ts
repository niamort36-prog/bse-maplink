import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;
const sockets: Socket[] = [];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

beforeAll(async () => {
  app = await testApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  orga = await newOrga(app);
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await app.close();
});

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  return { of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const body = (over: object = {}) => ({ id: crypto.randomUUID(), name: 'Plan du hangar', image: PNG, imageWidth: 800, imageHeight: 400, placement: { center: [2.35, 48.85], widthM: 120 }, ...over });

describe('images superposées (D100)', () => {
  it('l\'orga importe, règle et retire ; chaque joueur ne reçoit que ce qu\'il a le droit de voir', async () => {
    const ids = await openGameWithTeams(app, orga);
    const g = `/api/v1/games/${ids.gameId}`;
    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const blue = (await join(app, await invite(ids.blueId), 'Bleu')).headers!;
    const red = (await join(app, await invite(ids.redId), 'Rouge')).headers!;
    const list = async (h: Headers) => (await app.inject({ method: 'GET', url: `${g}/overlays`, headers: h })).json().overlays as Array<{ id: string; name: string }>;

    // Un joueur ne pose rien ; une image invalide est refusée.
    expect((await app.inject({ method: 'POST', url: `${g}/overlays`, headers: blue, payload: body() })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `${g}/overlays`, headers: orga, payload: body({ image: Buffer.from('pas une image du tout').toString('base64') }) })).statusCode).toBe(400);

    const cb = await client(blue);
    const cr = await client(red);
    const created = await app.inject({ method: 'POST', url: `${g}/overlays`, headers: orga, payload: body() });
    expect(created.statusCode).toBe(201);
    const o = created.json();
    expect(o).toMatchObject({ name: 'Plan du hangar', mime: 'image/png', widthM: 120, rotation: 0, opacity: 0.75, crop: { x: 0, y: 0, w: 1, h: 1 }, visibility: 'all', order: 0 });
    await settle();
    expect(cb.of('overlays:update').at(-1).overlays).toHaveLength(1);

    // Réservée aux Bleus : les Rouges ne la voient plus, ni dans la liste, ni en direct, ni l'image.
    const patched = await app.inject({ method: 'PATCH', url: `${g}/overlays/${o.id}`, headers: orga, payload: { visibility: 'team', teamId: ids.blueId, rotation: 45, opacity: 0.5, crop: { x: 0.25, y: 0, w: 0.5, h: 1 } } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ rotation: 45, opacity: 0.5, crop: { w: 0.5 } });
    await settle();
    expect(cb.of('overlays:update').at(-1).overlays.map((x: { id: string }) => x.id)).toEqual([o.id]);
    expect(cr.of('overlays:update').at(-1).overlays).toEqual([]);
    expect(await list(red)).toEqual([]);
    expect((await list(blue)).map((x) => x.id)).toEqual([o.id]);
    const img = await app.inject({ method: 'GET', url: `${g}/overlays/${o.id}/image`, headers: blue });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toContain('image/png');
    expect(img.rawPayload.toString('base64')).toBe(PNG);
    expect((await app.inject({ method: 'GET', url: `${g}/overlays/${o.id}/image`, headers: red })).statusCode).toBe(404);
    // Une équipe à choisir, et de cette partie.
    expect((await app.inject({ method: 'PATCH', url: `${g}/overlays/${o.id}`, headers: orga, payload: { visibility: 'team', teamId: null } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `${g}/overlays/${o.id}`, headers: orga, payload: { crop: { x: 0.8, y: 0, w: 0.5, h: 1 } } })).statusCode).toBe(400);

    // Orgas seulement, puis retirée.
    await app.inject({ method: 'PATCH', url: `${g}/overlays/${o.id}`, headers: orga, payload: { visibility: 'orga' } });
    expect(await list(blue)).toEqual([]);
    expect(await list(orga)).toHaveLength(1);
    // Le replay la montre (dans son dernier état).
    expect((await app.inject({ method: 'GET', url: `${g}/replay`, headers: orga })).json().overlays).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `${g}/overlays/${o.id}`, headers: orga })).statusCode).toBe(204);
    expect(await list(orga)).toEqual([]);
  });

  it('un terrain garde ses images et l\'équipe qui les voit', async () => {
    const ids = await openGameWithTeams(app, orga);
    const g = `/api/v1/games/${ids.gameId}`;
    await app.inject({ method: 'POST', url: `${g}/overlays`, headers: orga, payload: body({ name: 'Croquis', visibility: 'team', teamId: ids.redId }) });
    const terrainId = (await app.inject({ method: 'POST', url: `${g}/terrains`, headers: orga, payload: { name: 'Hangar' } })).json().id;
    const draft = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Suite' } })).json();
    const applied = await app.inject({ method: 'POST', url: `/api/v1/games/${draft.id}/terrain`, headers: orga, payload: { terrainId } });
    expect(applied.json()).toMatchObject({ overlays: 1, skipped: [] });
    const [copy] = (await app.inject({ method: 'GET', url: `/api/v1/games/${draft.id}/overlays`, headers: orga })).json().overlays;
    const teams = (await app.inject({ method: 'GET', url: `/api/v1/games/${draft.id}/teams`, headers: orga })).json() as Array<{ id: string; name: string }>;
    expect(copy).toMatchObject({ name: 'Croquis', visibility: 'team', teamId: teams.find((t) => t.name === 'Rouges')!.id, widthM: 120 });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${draft.id}/overlays/${copy.id}/image`, headers: orga })).rawPayload.toString('base64')).toBe(PNG);
  });
});
