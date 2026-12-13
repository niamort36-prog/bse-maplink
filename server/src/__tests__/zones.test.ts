import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { sql } from 'drizzle-orm';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;
const sockets: Socket[] = [];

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

/** Client Socket.IO qui note tout ce qu'il reçoit. */
async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}

const emit = (socket: Socket, event: string, data: object) =>
  new Promise<{ ok: boolean; code?: string }>((resolve) => socket.emit(event, data, resolve));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/status`, headers: orga, payload: { status: 'running' } });
  const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
  const a = (await join(app, await invite(ids.blueId), 'Bleu-A')).headers!;
  const b = (await join(app, await invite(ids.blueId), 'Bleu-B')).headers!;
  const r = (await join(app, await invite(ids.redId), 'Rouge-R')).headers!;
  const me = async (h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().membershipId as string;
  return { ...ids, a, b, r, aId: await me(a), rId: await me(r) };
}


const Z = (gameId: string) => `/api/v1/games/${gameId}/zones`;
const square = { type: 'Polygon', coordinates: [[[2.35, 48.85], [2.351, 48.85], [2.351, 48.8506], [2.35, 48.8506], [2.35, 48.85]]] };
const trigger = (o: object) => ({ id: crypto.randomUUID(), cooldownSeconds: 0, ...o });

describe('zones : visibilité (§3.3)', () => {
  it('un joueur ne voit que les zones de son équipe, sans les déclencheurs ; l\'orga voit tout', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const cr = await client(s.r);
    await settle();
    const res = await app.inject({
      method: 'POST',
      url: Z(s.gameId),
      headers: orga,
      payload: { name: 'Base rouge', shape: 'polygon', type: 'respawn', geometry: square, visibility: { mode: 'teams', teamIds: [s.redId] }, triggers: [trigger({ on: 'enter' })] },
    });
    expect(res.statusCode).toBe(201);
    const zone = res.json();
    await settle();
    // Seule l'équipe rouge la reçoit, et sans la configuration des alertes.
    expect(cr.of('zone:upserted')).toEqual([expect.objectContaining({ id: zone.id, triggers: [] })]);
    expect(cb.of('zone:upserted')).toEqual([]);
    expect(JSON.stringify(cb.received)).not.toContain(zone.id);
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: s.b })).json()).toEqual([]);
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: s.r })).json()[0].triggers).toEqual([]);
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: orga })).json()[0].triggers).toHaveLength(1);

    // Rendue visible à tous : les bleus la reçoivent ; puis réservée à l'orga : retirée chez les rouges.
    await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${zone.id}`, headers: orga, payload: { visibility: { mode: 'all', teamIds: [] } } });
    await settle();
    expect(cb.of('zone:upserted')).toHaveLength(1);
    await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${zone.id}`, headers: orga, payload: { visibility: { mode: 'orga', teamIds: [] } } });
    await settle();
    expect(cr.of('zone:removed')).toEqual([{ id: zone.id }]);
    expect(cb.of('zone:removed')).toEqual([{ id: zone.id }]);
  });

  it("nom caché aux joueurs : la zone leur arrive sans nom, l'orga le garde, les alertes aussi", async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const ca = await client(s.a);
    const co = await client(orga);
    await emit(co.socket, 'orga:watch', { gameId: s.gameId });
    await settle();
    const res = await app.inject({
      method: 'POST',
      url: Z(s.gameId),
      headers: orga,
      payload: {
        name: 'Cache d\'armes',
        shape: 'polygon',
        type: 'objective',
        geometry: square,
        style: { hideName: true },
        triggers: [trigger({ on: 'enter', alert: { orga: true, ownTeam: true }, message: 'Zone atteinte' })],
      },
    });
    expect(res.statusCode).toBe(201);
    await settle();
    expect(cb.of('zone:upserted')).toEqual([expect.objectContaining({ id: res.json().id, name: '' })]);
    expect(JSON.stringify(cb.received)).not.toContain("Cache d'armes");
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: s.b })).json()[0].name).toBe('');
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: orga })).json()[0]).toMatchObject({ name: "Cache d'armes", style: { hideName: true } });

    await emit(ca.socket, 'position', { lon: 2.3497, lat: 48.8503, accuracy: 5 });
    await settle(1100);
    await emit(ca.socket, 'position', { lon: 2.3502, lat: 48.8503, accuracy: 5 });
    await settle(1100);
    expect(co.of('zone:alert')).toEqual([expect.objectContaining({ zoneName: "Cache d'armes", message: 'Zone atteinte' })]);
    expect(cb.of('zone:alert')).toEqual([expect.objectContaining({ zoneName: '', message: 'Zone atteinte' })]);
    expect(JSON.stringify(cb.received)).not.toContain("Cache d'armes");

    // L'orga rend le nom visible : les joueurs le reçoivent.
    await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${res.json().id}`, headers: orga, payload: { style: { hideName: false } } });
    await settle();
    expect(cb.of('zone:upserted').at(-1)).toMatchObject({ name: "Cache d'armes" });
  });

  it('seul l\'orga crée, modifie, supprime', async () => {
    const s = await scenario();
    const body = { name: 'Z', shape: 'polygon', geometry: square };
    expect((await app.inject({ method: 'POST', url: Z(s.gameId), headers: s.a, payload: body })).statusCode).toBe(404);
    const zone = (await app.inject({ method: 'POST', url: Z(s.gameId), headers: orga, payload: body })).json();
    expect((await app.inject({ method: 'DELETE', url: `${Z(s.gameId)}/${zone.id}`, headers: s.a })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `${Z(s.gameId)}/${zone.id}`, headers: orga })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: Z(s.gameId), headers: orga })).json()).toEqual([]);
  });

  it('refuse une équipe d\'une autre partie', async () => {
    const s = await scenario();
    const other = await openGameWithTeams(app, orga);
    const res = await app.inject({ method: 'POST', url: Z(s.gameId), headers: orga, payload: { name: 'Z', shape: 'polygon', geometry: square, visibility: { mode: 'teams', teamIds: [other.blueId] } } });
    expect(res.statusCode).toBe(400);
  });
});

describe('quadrillage (D58)', () => {
  it('l\'orga pose un quadrillage sur un rectangle ; le joueur le reçoit ; les règles sont tenues', async () => {
    const s = await scenario();
    const res = await app.inject({ method: 'POST', url: Z(s.gameId), headers: orga, payload: { name: 'Q', shape: 'rectangle', type: 'grid', geometry: square, style: { gridSize: 25, fillOpacity: 0 } } });
    expect(res.statusCode).toBe(201);
    const grid = res.json();
    expect(grid.style.gridSize).toBe(25);
    const seen = (await app.inject({ method: 'GET', url: Z(s.gameId), headers: s.a })).json();
    expect(seen.map((z: { type: string }) => z.type)).toEqual(['grid']);
    // Taille hors bornes, forme autre qu'un rectangle, déclencheur : refusés.
    expect((await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${grid.id}`, headers: orga, payload: { style: { gridSize: 2 } } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${grid.id}`, headers: orga, payload: { triggers: [trigger({ on: 'enter' })] } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: Z(s.gameId), headers: orga, payload: { name: 'P', shape: 'polygon', type: 'grid', geometry: square, style: { gridSize: 25 } } })).statusCode).toBe(400);
    const plain = (await app.inject({ method: 'POST', url: Z(s.gameId), headers: orga, payload: { name: 'R', shape: 'polygon', geometry: square } })).json();
    expect((await app.inject({ method: 'PATCH', url: `${Z(s.gameId)}/${plain.id}`, headers: orga, payload: { type: 'grid', style: { gridSize: 25 } } })).statusCode).toBe(400);
    // Un joueur ne peut pas en créer.
    expect((await app.inject({ method: 'POST', url: Z(s.gameId), headers: s.a, payload: { name: 'Q2', shape: 'rectangle', type: 'grid', geometry: square, style: { gridSize: 25 } } })).statusCode).toBe(404);
  });
});

describe('géofences (§3.3)', () => {
  it('entrée et sortie calculées par le serveur, alertes aux seuls destinataires choisis, journal', async () => {
    const s = await scenario();
    await app.inject({
      method: 'POST',
      url: Z(s.gameId),
      headers: orga,
      payload: {
        name: 'Village',
        shape: 'polygon',
        type: 'objective',
        geometry: square,
        visibility: { mode: 'orga', teamIds: [] },
        triggers: [trigger({ on: 'enter', alert: { orga: true, ownTeam: true }, message: '{joueur} ({equipe}) entre dans {zone}' })],
      },
    });
    await app.inject({
      method: 'POST',
      url: Z(s.gameId),
      headers: orga,
      payload: {
        name: 'Puits',
        shape: 'circle',
        geometry: { type: 'Point', coordinates: [2.3502, 48.8503] },
        style: { radius: 20 },
        triggers: [trigger({ on: 'exit', alert: { orga: false, self: true }, message: 'Vous quittez {zone}' })],
      },
    });
    const ca = await client(s.a);
    const cb = await client(s.b);
    const cr = await client(s.r);
    const co = await client(orga);
    await emit(co.socket, 'orga:watch', { gameId: s.gameId });

    const step = async (lon: number) => {
      expect((await emit(ca.socket, 'position', { lon, lat: 48.8503, accuracy: 5 })).ok).toBe(true);
      await settle(1100);
    };
    await step(2.3497); // dehors : état appris, rien
    expect(co.of('zone:alert')).toEqual([]);
    await step(2.3502); // dans le village et dans le puits
    await step(2.3506); // toujours au village, sorti du puits

    const village = { zoneName: 'Village', event: 'enter', message: 'Bleu-A (Bleus) entre dans Village' };
    expect(co.of('zone:alert')).toEqual([expect.objectContaining(village)]);
    expect(cb.of('zone:alert')).toEqual([expect.objectContaining(village)]);
    expect(cr.of('zone:alert')).toEqual([]);
    // Le joueur reçoit l'alerte de son équipe et la sienne (sortie du puits), l'orga non pour le puits.
    expect(ca.of('zone:alert').map((x: { message: string }) => x.message)).toEqual(['Bleu-A (Bleus) entre dans Village', 'Vous quittez Puits']);
    expect(JSON.stringify(cr.received)).not.toContain('Village');

    // Journal : en direct pour l'orga, et relisible.
    expect(co.of('journal:new').map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['zone_enter', 'zone_exit']));
    const journal = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: orga })).json();
    expect(journal[0]).toMatchObject({ type: 'zone_exit', isKeyEvent: true, payload: { zoneName: 'Puits', membershipId: s.aId } });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: s.a })).statusCode).toBe(404);
  }, 15_000);
});
