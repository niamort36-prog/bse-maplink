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

const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));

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
  const unit = async (name: string, parentId: string | null) =>
    (await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/units`, headers: orga, payload: { teamId: ids.blueId, name, parentId, kind: 'squad' } })).json().id as string;
  const G1 = await unit('Alpha', null);
  const member = async (teamId: string, level: number, unitId: string | null, nickname: string) => {
    const token = (await createInvite(app, orga, ids.gameId, { teamId, level, unitId })).json().token;
    const headers = (await join(app, token, nickname)).headers!;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
    return { headers, id: me.membershipId as string };
  };
  const a1 = await member(ids.blueId, 5, G1, 'Alpha1');
  const b1 = await member(ids.blueId, 5, null, 'Bleu2');
  const r1 = await member(ids.redId, 5, null, 'Rouge');
  return { ...ids, G1, a1, b1, r1 };
}

const url = (s: { gameId: string }, rest = '') => `/api/v1/games/${s.gameId}/missions${rest}`;

describe('missions (D94)', () => {
  it('cachée jusqu\'à l\'attribution, puis aux seuls destinataires ; accusé ; jugée avec des points', async () => {
    const s = await scenario();
    const ca = await client(s.a1.headers);
    const cb = await client(s.b1.headers);
    const cr = await client(s.r1.headers);
    const created = await app.inject({
      method: 'POST',
      url: url(s),
      headers: orga,
      payload: { title: 'Sabotage', description: 'Détruire le relais', objectives: ['Atteindre le relais', 'Poser la charge'], position: [2.35, 48.85] },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    await settle();
    // Brouillon : personne ne le voit, même dans les trames.
    expect(ca.of('mission:upserted')).toEqual([]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json()).toEqual([]);
    // Un joueur ne crée pas de mission.
    expect((await app.inject({ method: 'POST', url: url(s), headers: s.a1.headers, payload: { title: 'x' } })).statusCode).toBe(404);

    const assigned = await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'unit', teamId: s.blueId, unitId: s.G1 } });
    expect(assigned.json()).toMatchObject({ status: 'assigned', targetName: 'Alpha', recipients: [expect.objectContaining({ membershipId: s.a1.id, ackAt: null })] });
    await settle();
    expect(ca.of('mission:upserted')).toEqual([expect.objectContaining({ id, title: 'Sabotage' })]);
    expect(cb.of('mission:upserted')).toEqual([]);
    expect(cr.of('mission:upserted')).toEqual([]);

    const ack = await app.inject({ method: 'POST', url: url(s, `/${id}/ack`), headers: s.a1.headers });
    expect(ack.json().recipients[0].ackAt).not.toBeNull();
    expect((await app.inject({ method: 'POST', url: url(s, `/${id}/ack`), headers: s.b1.headers })).statusCode).toBe(404);

    const resolved = await app.inject({ method: 'POST', url: url(s, `/${id}/resolve`), headers: orga, payload: { result: 'success', scoreDelta: 50 } });
    expect(resolved.json()).toMatchObject({ status: 'success', scoreDelta: 50 });
    const journal = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['mission_assigned', 'mission_resolved', 'score_adjusted']));
    // Une mission jugée ne se réattribue pas.
    expect((await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'team', teamId: s.blueId } })).statusCode).toBe(409);
  });

  it('réattribuer retire la mission aux anciens destinataires', async () => {
    const s = await scenario();
    const ca = await client(s.a1.headers);
    const id = (await app.inject({ method: 'POST', url: url(s), headers: orga, payload: { title: 'Reco' } })).json().id;
    await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.a1.id } });
    await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.b1.id } });
    await settle();
    expect(ca.of('mission:removed')).toEqual([{ id }]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.a1.headers })).json()).toEqual([]);
    expect((await app.inject({ method: 'GET', url: url(s), headers: s.b1.headers })).json()).toHaveLength(1);
    // Un joueur d'une autre équipe ne peut pas être visé avec l'équipe bleue.
    const wrong = await app.inject({ method: 'POST', url: url(s, `/${id}/assign`), headers: orga, payload: { target: 'member', teamId: s.blueId, membershipId: s.r1.id } });
    expect(wrong.statusCode).toBe(404);
  });
});
