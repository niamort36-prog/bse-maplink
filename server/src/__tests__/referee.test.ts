import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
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

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const emit = (socket: Socket, event: string, data: object) =>
  new Promise<{ ok: boolean; code?: string }>((resolve) => socket.emit(event, data, resolve));

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  await settle(200);
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/status`, headers: orga, payload: { status: 'running' } });
  const unitId = (await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/units`, headers: orga, payload: { teamId: ids.blueId, name: 'Alpha', parentId: null, kind: 'squad' } })).json().id as string;
  const member = async (body: Record<string, unknown>, nickname: string) => {
    const invite = (await createInvite(app, orga, ids.gameId, body)).json();
    const headers = (await join(app, invite.token, nickname)).headers!;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
    return { headers, id: me.membershipId as string, me };
  };
  const blue = await member({ teamId: ids.blueId, level: 5, unitId }, 'Bleu');
  const red = await member({ teamId: ids.redId, level: 5, unitId: null }, 'Rouge');
  const ref = await member({ marshal: true, level: 5 }, 'Zèbre');
  return { ...ids, unitId, blue, red, ref };
}

describe('Marshall (D93)', () => {
  it('invitation : orga seulement, sans équipe, profil « Marshall »', async () => {
    const s = await scenario();
    expect(s.ref.me).toMatchObject({ marshal: true, marshalVisible: false, rankLabel: 'Marshall', team: null });
    // Un joueur ne crée pas d'invitation Marshall.
    const res = await createInvite(app, s.blue.headers, s.gameId, { marshal: true, level: 5 });
    expect(res.statusCode).toBe(403);
  });

  it('vue omnisciente en lecture, sans écriture d\'orga', async () => {
    const s = await scenario();
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/objects`, headers: s.red.headers, payload: { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, style: { icon: 'x' }, share: 'team' } });
    const live = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: s.ref.headers })).json();
    expect(live.view).toBe('omniscient');
    expect(live.members.map((m: { nickname: string }) => m.nickname).sort()).toEqual(['Bleu', 'Rouge', 'Zèbre']);
    const units = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/units`, headers: s.ref.headers })).json();
    expect(units).toHaveLength(1);
    // Pas d'accès aux écritures de l'orga (ex. : créer une zone).
    const zone = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/zones`, headers: s.ref.headers, payload: { name: 'Z', kind: 'objective', geometry: { type: 'Point', coordinates: [2.35, 48.85] } } });
    expect(zone.statusCode).toBeGreaterThanOrEqual(400);
  });

  it('chat : canal staff avec l\'orga, jamais les canaux des équipes', async () => {
    const s = await scenario();
    const cr = await client(s.ref.headers);
    const cb = await client(s.blue.headers);
    // Message d'équipe : rien dans les trames du Marshall.
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: s.blue.headers, payload: { id: randomUUID(), channel: 'team', body: 'secret' } });
    // Staff : orga → Marshall, rien aux joueurs.
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: orga, payload: { id: randomUUID(), channel: 'staff', body: 'staff' } });
    const reply = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: s.ref.headers, payload: { id: randomUUID(), channel: 'staff', body: 'reçu' } });
    expect(reply.statusCode).toBe(200);
    // Fil orga d'une équipe : le Marshall le partage.
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: s.blue.headers, payload: { id: randomUUID(), channel: 'orga', body: 'question' } });
    await settle();
    expect(cr.of('message:new').map((m) => m.body)).toEqual(['staff', 'reçu', 'question']);
    expect(cb.of('message:new').map((m) => m.body)).toEqual(['secret', 'question']);
    const list = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/messages`, headers: s.ref.headers })).json();
    expect(list.map((m: { body: string }) => m.body)).toEqual(['staff', 'reçu', 'question']);
    // Un joueur n'écrit pas au staff.
    const denied = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: s.blue.headers, payload: { id: randomUUID(), channel: 'staff', body: 'x' } });
    expect(denied.statusCode).toBe(403);
  });

  it('position : cachée aux joueurs, puis visible de tous', async () => {
    const s = await scenario();
    let cr = await client(s.ref.headers);
    const cb = await client(s.blue.headers);
    await emit(cr.socket, 'position', { lon: 2.35, lat: 48.85, accuracy: 5 });
    await settle();
    expect(cb.of('member:position')).toEqual([]);
    const res = await app.inject({ method: 'PUT', url: `/api/v1/games/${s.gameId}/marshal/visibility`, headers: s.ref.headers, payload: { visible: true } });
    expect(res.json()).toMatchObject({ marshalVisible: true });
    await settle();
    expect(cb.of('member:joined')).toEqual([expect.objectContaining({ membershipId: s.ref.id, marshal: true })]);
    cr = await client(s.ref.headers);
    await settle(1100);
    await emit(cr.socket, 'position', { lon: 2.3501, lat: 48.8501, accuracy: 5 });
    await settle();
    expect(cb.of('member:position')).toEqual([expect.objectContaining({ membershipId: s.ref.id })]);
    // Le joueur le voit aussi dans sa photo live.
    const live = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: s.red.headers })).json();
    expect(live.members.find((m: { marshal?: boolean }) => m.marshal)).toMatchObject({ membershipId: s.ref.id });
  });

  it('bons points et avertissements : journal, signalés à qui est noté', async () => {
    const s = await scenario();
    const cb = await client(s.blue.headers);
    const cred = await client(s.red.headers);
    const warn = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/referee-notes`, headers: s.ref.headers, payload: { kind: 'warning', membershipId: s.blue.id, note: 'Tir à bout portant' } });
    expect(warn.statusCode).toBe(201);
    expect(warn.json()).toMatchObject({ kind: 'warning', targetName: 'Bleu', byName: 'Zèbre', teamId: s.blueId });
    const good = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/referee-notes`, headers: orga, payload: { kind: 'good', unitId: s.unitId } });
    expect(good.json()).toMatchObject({ targetName: 'Alpha', byName: 'Orga' });
    await settle();
    expect(cb.of('referee:note').map((n) => n.kind)).toEqual(['warning', 'good']);
    expect(cred.of('referee:note')).toEqual([]);
    const list = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/referee-notes`, headers: s.ref.headers })).json();
    expect(list).toHaveLength(2);
    const journal = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: orga })).json();
    expect(journal.some((e: { type: string }) => e.type === 'referee_note')).toBe(true);
    // Un joueur ne note personne.
    const denied = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/referee-notes`, headers: s.red.headers, payload: { kind: 'good', membershipId: s.blue.id } });
    expect(denied.statusCode).toBe(403);
  });
});
