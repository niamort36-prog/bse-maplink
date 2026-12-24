import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { distanceMeters, placeFrom, type StanceState } from '@bse/shared';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
let base: string;
let orga: Headers;
const sockets: Socket[] = [];
const O: [number, number] = [2.35, 48.85];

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
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms));

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((ok, ko) => (socket.on('hello', () => ok()), socket.on('connect_error', ko)));
  await settle();
  return { of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const call = (method: 'GET' | 'PUT' | 'PATCH' | 'DELETE' | 'POST', path: string, headers: Headers, payload?: object) =>
    app.inject({ method, url: `/api/v1/games/${ids.gameId}${path}`, headers, ...(payload ? { payload } : {}) });
  const unit = async (name: string, kind: string, parentId: string | null) => (await call('POST', '/units', orga, { teamId: ids.blueId, name, parentId, kind })).json().id as string;
  const squad = await unit('Alpha', 'squad', null);
  const team = await unit('Alpha 1', 'team', squad);
  const member = async (level: number, unitId: string | null, nickname: string) => {
    const token = (await createInvite(app, orga, ids.gameId, { teamId: ids.blueId, level, unitId })).json().token;
    const joined = await join(app, token, nickname);
    if (!joined.headers) throw new Error(joined.res.body);
    const headers = joined.headers;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
    return { headers, id: me.membershipId as string };
  };
  const at = (m: { headers: Headers }, [lon, lat]: [number, number]) => app.inject({ method: 'POST', url: '/api/v1/me/position', headers: m.headers, payload: { lon, lat, accuracy: 5 } });
  return { ...ids, call, squad, team, member, at };
}

describe('dispositif du groupe (D121)', () => {
  it('le chef place son groupe ; chacun est prévenu et ne reçoit que sa place', async () => {
    const s = await scenario();
    const chief = await s.member(4, s.squad, 'Chef');
    const body = { kind: 'formation', shape: 'wedge', spacing: 10 };
    // Sans position, puis sans équipier : refusé.
    expect((await s.call('PUT', '/stance', chief.headers, body)).json().error.code).toBe('NO_POSITION');
    await s.at(chief, O);
    expect((await s.call('PUT', '/stance', chief.headers, body)).json().error.code).toBe('NO_TEAMMATE');

    const a = await s.member(5, s.squad, 'Alain');
    const b = await s.member(5, s.team, 'Bruno');
    const other = await s.member(5, null, 'Ailleurs');
    const [ca, co] = [await client(a.headers), await client(other.headers)];
    expect((await s.call('PUT', '/stance', a.headers, body)).statusCode).toBe(403);
    expect((await s.call('PUT', '/stance', chief.headers, { kind: 'formation', spacing: 10 })).statusCode).toBe(400);

    const state = (await s.call('PUT', '/stance', chief.headers, body)).json() as StanceState;
    expect(state.lead!.slots.map((x) => x.membershipId).sort()).toEqual([a.id, b.id].sort());
    await settle();
    const mine = ca.of('stance:update').at(-1) as StanceState;
    expect(mine.lead).toBeNull();
    expect(mine.mine!.slots.map((x) => x.membershipId)).toEqual([a.id]);
    expect(ca.of('stance:alert')).toEqual([{ kind: 'formation', shape: 'wedge', spacing: 10 }]);
    expect([...co.of('stance:update'), ...co.of('stance:alert')]).toEqual([]);

    // Réorientée : mêmes places, pas de seconde alerte.
    const turned = (await s.call('PUT', '/stance', chief.headers, { ...body, axis: 90 })).json() as StanceState;
    expect(turned.lead!.axis).toBe(90);
    // La formation suit le chef.
    await settle(1100);
    const next = placeFrom(O, 90, 0, 20);
    await s.at(chief, next);
    await settle();
    const moved = ca.of('stance:update').at(-1) as StanceState;
    const p = moved.mine!.slots[0]!.position;
    expect(distanceMeters({ lon: p[0], lat: p[1] }, { lon: next[0], lat: next[1] })).toBeLessThan(16);
    expect(ca.of('stance:alert')).toHaveLength(1);

    // Levée : plus rien chez les hommes.
    expect((await s.call('DELETE', '/stance', chief.headers)).statusCode).toBe(204);
    await settle();
    expect(ca.of('stance:update').at(-1)).toEqual({ lead: null, mine: null });
  });

  it('les secteurs restent sur place ; une équipe de feu reprend ses hommes ; fin de partie', async () => {
    const s = await scenario();
    const chief = await s.member(4, s.squad, 'Chef');
    const a = await s.member(5, s.squad, 'Alain');
    const tl = await s.member(4, s.team, 'Chef équipe');
    const b = await s.member(5, s.team, 'Bruno');
    for (const m of [chief, tl]) await s.at(m, O);
    const first = (await s.call('PUT', '/stance', chief.headers, { kind: 'sector', spacing: 15 })).json() as StanceState;
    expect(first.lead!.slots).toHaveLength(3);
    await settle(1100);
    await s.at(chief, placeFrom(O, 0, 0, 25));
    expect((await s.call('GET', '/stance', chief.headers)).json()).toEqual(first);

    await s.call('PUT', '/stance', tl.headers, { kind: 'formation', shape: 'line', spacing: 5 });
    const after = (await s.call('GET', '/stance', chief.headers)).json() as StanceState;
    expect(after.lead!.slots.map((x) => x.membershipId).sort()).toEqual([a.id, tl.id].sort());
    expect(((await s.call('GET', '/stance', b.headers)).json() as StanceState).mine!.leaderId).toBe(tl.id);

    // Un homme retiré du groupe perd sa place.
    await s.call('PUT', `/members/${a.id}/unit`, orga, { unitId: null });
    expect(((await s.call('GET', '/stance', a.headers)).json() as StanceState).mine).toBeNull();
    for (const status of ['running', 'ended']) await s.call('POST', '/status', orga, { status });
    expect((await s.call('GET', '/stance', chief.headers)).json()).toEqual({ lead: null, mine: null });
  });

  it('un chef change la fonction de ses hommes, pas celle des autres', async () => {
    const s = await scenario();
    const chief = await s.member(4, s.squad, 'Chef');
    const a = await s.member(5, s.squad, 'Alain');
    const other = await s.member(5, null, 'Ailleurs');
    expect((await s.call('PATCH', `/members/${a.id}`, chief.headers, { individualRole: 'mg' })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: a.headers })).json().individualRole).toBe('mg');
    expect((await s.call('PATCH', `/members/${other.id}`, chief.headers, { individualRole: 'mg' })).statusCode).toBe(403);
    expect((await s.call('PATCH', `/members/${chief.id}`, a.headers, { individualRole: 'mg' })).statusCode).toBe(403);
  });
});
