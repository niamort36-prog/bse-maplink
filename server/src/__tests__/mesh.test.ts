import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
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

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  return { socket, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}
const emit = (socket: Socket, event: string, data: object) => new Promise<any>((resolve) => socket.emit(event, data, resolve));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

describe('relais Meshtastic (D73)', () => {
  it("une clé par équipe, aux seuls joueurs de l'équipe", async () => {
    const ids = await openGameWithTeams(app, orga);
    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const a = (await join(app, await invite(ids.blueId), 'Alpha')).headers!;
    const b = (await join(app, await invite(ids.blueId), 'Bravo')).headers!;
    const r = (await join(app, await invite(ids.redId), 'Romeo')).headers!;
    const key = (h: Headers) => app.inject({ method: 'GET', url: `/api/v1/games/${ids.gameId}/mesh-key`, headers: h });
    const ka = (await key(a)).json();
    expect(ka).toMatchObject({ teamId: ids.blueId });
    expect(Buffer.from(ka.key, 'base64')).toHaveLength(16);
    expect((await key(b)).json().key).toBe(ka.key);
    expect((await key(r)).json().key).not.toBe(ka.key);
    expect((await key(orga)).statusCode).toBe(403);
  });

  it("un équipier relaie une position entendue à la radio ; doublons, vieilleries et adversaires écartés", async () => {
    const ids = await openGameWithTeams(app, orga);
    await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/status`, headers: orga, payload: { status: 'running' } });
    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const offline = await join(app, await invite(ids.blueId), 'Hors-réseau');
    const relay = (await join(app, await invite(ids.blueId), 'Relais')).headers!;
    const enemy = (await join(app, await invite(ids.redId), 'Ennemi')).headers!;
    const cRelay = await client(relay);
    const cEnemy = await client(enemy);
    const target = offline.res.json().profile.membershipId as string;
    const at = Date.now() - 20_000;
    const msg = { kind: 'position', membershipId: target, lon: 2.35, lat: 48.85, accuracy: 8, at };
    expect(await emit(cRelay.socket, 'mesh:relay', msg)).toEqual({ ok: true });
    await settle();
    expect(cRelay.of('member:position')).toEqual([
      expect.objectContaining({ membershipId: target, position: expect.objectContaining({ lon: 2.35, lat: 48.85, recordedAt: new Date(at).toISOString() }) }),
    ]);
    expect(cEnemy.of('member:position')).toEqual([]);
    // La même trame relayée par un autre joueur : ignorée, pas de second envoi.
    expect(await emit(cRelay.socket, 'mesh:relay', msg)).toEqual({ ok: true });
    // Plus ancienne que la dernière connue : historique seulement.
    expect(await emit(cRelay.socket, 'mesh:relay', { ...msg, lon: 2.3501, at: at - 5000 })).toEqual({ ok: true });
    await settle();
    expect(cRelay.of('member:position')).toHaveLength(1);
    // Un relais qui échoue (ici, joueur inconnu de l'équipe adverse) n'empêche pas un équipier de reverser la même trame.
    const later = { ...msg, at: at + 500, lon: 2.35001 };
    expect((await emit(cEnemy.socket, 'mesh:relay', later)).ok).toBe(false);
    expect(await emit(cRelay.socket, 'mesh:relay', later)).toEqual({ ok: true });
    await settle();
    expect(cRelay.of('member:position')).toHaveLength(2);
    // Un adversaire ne relaie pas pour l'équipe bleue ; une donnée trop vieille est refusée.
    expect((await emit(cEnemy.socket, 'mesh:relay', { ...msg, at: at + 1000 })).code).toBe('FORBIDDEN');
    expect((await emit(cRelay.socket, 'mesh:relay', { ...msg, at: Date.now() - 3_600_000 })).code).toBe('MESH_STALE');
    // Statut relayé ; un statut plus ancien n'écrase pas le plus récent.
    expect(await emit(cRelay.socket, 'mesh:relay', { kind: 'status', membershipId: target, status: 'hit', at })).toEqual({ ok: true });
    expect(await emit(cRelay.socket, 'mesh:relay', { kind: 'status', membershipId: target, status: 'alive', at: at - 60_000 })).toEqual({ ok: true });
    await settle();
    expect(cRelay.of('member:status')).toEqual([{ membershipId: target, status: 'hit' }]);
    const replay = await app.inject({ method: 'GET', url: `/api/v1/games/${ids.gameId}/replay/positions?from=${new Date(at - 60_000).toISOString()}&to=${new Date().toISOString()}`, headers: orga });
    expect(replay.statusCode).toBe(200);
    expect(JSON.stringify(replay.json())).toContain('2.3501');
  });

  it("message d'équipe et marqueur entendus à la radio : créés au nom de l'auteur, sans doublon à son retour", async () => {
    const ids = await openGameWithTeams(app, orga);
    await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/status`, headers: orga, payload: { status: 'running' } });
    const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
    const offline = await join(app, await invite(ids.blueId), 'Hors-réseau');
    const author = offline.headers!;
    const relay = (await join(app, await invite(ids.blueId), 'Relais')).headers!;
    const enemy = (await join(app, await invite(ids.redId), 'Ennemi')).headers!;
    const cRelay = await client(relay);
    const cEnemy = await client(enemy);
    const target = offline.res.json().profile.membershipId as string;
    const at = Date.now() - 10_000;
    const message = { kind: 'message', membershipId: target, id: randomUUID(), body: 'Contact au nord', position: { lon: 2.35, lat: 48.85 }, at };
    expect(await emit(cRelay.socket, 'mesh:relay', message)).toEqual({ ok: true });
    const object = {
      id: randomUUID(),
      kind: 'marker',
      geometry: { type: 'Point', coordinates: [2.351, 48.851] },
      style: { affiliation: 'hostile', color: '#FF2222' },
      label: 'Ennemi vu',
      shareScope: 'team',
    };
    expect(await emit(cRelay.socket, 'mesh:relay', { kind: 'object', membershipId: target, object, at })).toEqual({ ok: true });
    await settle();
    expect(cRelay.of('message:new')).toEqual([expect.objectContaining({ id: message.id, senderMembershipId: target, channel: 'team', body: 'Contact au nord' })]);
    expect(cRelay.of('object:upserted')).toEqual([expect.objectContaining({ id: object.id, ownerMembershipId: target, label: 'Ennemi vu' })]);
    expect(cEnemy.of('message:new')).toEqual([]);
    expect(cEnemy.of('object:upserted')).toEqual([]);
    // L'auteur retrouve le réseau et vide sa file : mêmes identifiants, rien de neuf.
    const again = await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/messages`, headers: author, payload: { id: message.id, channel: 'team', body: 'Contact au nord', position: message.position } });
    expect(again.statusCode).toBeLessThan(300);
    const againObj = await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/objects`, headers: author, payload: object });
    expect(againObj.statusCode).toBeLessThan(300);
    await settle();
    expect(cRelay.of('message:new')).toHaveLength(1);
    // Un objet qui n'est pas partagé à toute l'équipe ne passe pas par la radio.
    const own = await emit(cRelay.socket, 'mesh:relay', { kind: 'object', membershipId: target, object: { ...object, id: randomUUID(), shareScope: 'self' }, at });
    expect(own.code).toBe('VALIDATION');
  });
});

