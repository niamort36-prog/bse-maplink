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

async function client(headers: Headers) {
  const received: Array<{ event: string; data: any }> = [];
  const socket = connect(base, { path: '/realtime', auth: { token: headers.authorization.slice(7) }, transports: ['websocket'] });
  sockets.push(socket);
  socket.onAny((event, data) => received.push({ event, data }));
  await new Promise<void>((resolve, reject) => {
    socket.on('hello', () => resolve());
    socket.on('connect_error', reject);
  });
  // Le temps de rejoindre les rooms d'équipe et d'unité.
  await settle(150);
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}

/**
 * Bleus : section S > groupes G1, G2. Chef de groupe et joueur en G1, joueur
 * en G2, capitaine en S, commandant sans unité. Rouges : un joueur.
 */
async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const unit = async (name: string, parentId: string | null, kind = 'squad') =>
    (await app.inject({ method: 'POST', url: `/api/v1/games/${ids.gameId}/units`, headers: orga, payload: { teamId: ids.blueId, name, parentId, kind } })).json().id as string;
  const S = await unit('Section', null, 'section');
  const G1 = await unit('Alpha', S);
  const G2 = await unit('Bravo', S);
  const member = async (teamId: string, level: number, unitId: string | null, nickname: string) => {
    const token = (await createInvite(app, orga, ids.gameId, { teamId, level, unitId })).json().token;
    const headers = (await join(app, token, nickname)).headers!;
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json();
    return { headers, id: me.membershipId as string };
  };
  return {
    ...ids,
    S,
    G1,
    G2,
    sl: await member(ids.blueId, 4, G1, 'Chef-Alpha'),
    a: await member(ids.blueId, 5, G1, 'Alpha-2'),
    b: await member(ids.blueId, 5, G2, 'Bravo-1'),
    cpt: await member(ids.blueId, 3, S, 'Capitaine'),
    cdt: await member(ids.blueId, 2, null, 'Commandant'),
    r: await member(ids.redId, 5, null, 'Rouge'),
  };
}


const msg = (channel: string, over: Record<string, unknown> = {}) => ({ id: randomUUID(), channel, body: 'Contact au nord', ...over });
const send = (gameId: string, h: Headers, body: object) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/messages`, headers: h, payload: body });
const inbox = async (gameId: string, h: Headers) =>
  ((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/messages`, headers: h })).json() as Array<{ id: string }>).map((m) => m.id);

describe('chat (§4.8)', () => {
  it('canal équipe : en direct chez les alliés avec l\'heure serveur, rien chez l\'adversaire', async () => {
    const s = await scenario();
    const cb = await client(s.b.headers);
    const cr = await client(s.r.headers);
    const m = msg('team', { position: { lon: 2.4, lat: 47.08 } });
    const res = await send(s.gameId, s.a.headers, m);
    expect(res.statusCode).toBe(200);
    expect(res.json().senderName).toBe('Alpha-2');
    await settle();
    expect(cb.of('message:new').map((x) => x.id)).toEqual([m.id]);
    expect(cb.of('message:new')[0].position).toEqual({ lon: 2.4, lat: 47.08 });
    expect(JSON.stringify(cr.received)).not.toContain(m.id);
    expect(await inbox(s.gameId, s.r.headers)).toEqual([]);
  });

  it('canal escouade : le groupe seulement', async () => {
    const s = await scenario();
    const cb = await client(s.b.headers);
    const m = msg('unit');
    await send(s.gameId, s.a.headers, m);
    await settle();
    expect(await inbox(s.gameId, s.sl.headers)).toEqual([m.id]);
    expect(await inbox(s.gameId, s.b.headers)).toEqual([]);
    expect(cb.of('message:new')).toEqual([]);
  });

  it('canal commandement : commandant et capitaine ; un chef de groupe n\'y écrit pas', async () => {
    const s = await scenario();
    const ccdt = await client(s.cdt.headers);
    const csl = await client(s.sl.headers);
    const m = msg('command');
    expect((await send(s.gameId, s.cpt.headers, m)).statusCode).toBe(200);
    await settle();
    expect(ccdt.of('message:new').map((x) => x.id)).toEqual([m.id]);
    expect(csl.of('message:new')).toEqual([]);
    expect((await send(s.gameId, s.sl.headers, msg('command'))).json().error.code).toBe('FORBIDDEN');
  });

  it('message privé : le destinataire seul ; jamais à un ennemi', async () => {
    const s = await scenario();
    const cb = await client(s.b.headers);
    const csl = await client(s.sl.headers);
    const m = msg('dm', { recipientMembershipId: s.b.id });
    await send(s.gameId, s.a.headers, m);
    await settle();
    expect(cb.of('message:new').map((x) => x.id)).toEqual([m.id]);
    expect(csl.of('message:new')).toEqual([]);
    expect((await send(s.gameId, s.a.headers, msg('dm', { recipientMembershipId: s.r.id }))).statusCode).toBe(400);
  });

  it('canal orga : l\'orga lit tout, parle à une équipe ou à toutes', async () => {
    const s = await scenario();
    const cr = await client(s.r.headers);
    const toBlue = msg('orga', { teamId: s.blueId, body: 'Bleus : repli' });
    const toAll = msg('orga', { body: 'Fin dans 10 min' });
    expect((await send(s.gameId, orga, toBlue)).json().senderName).toBe('Orga');
    await send(s.gameId, orga, toAll);
    await settle();
    expect(cr.of('message:new').map((x) => x.id)).toEqual([toAll.id]);
    expect(await inbox(s.gameId, s.a.headers)).toEqual([toBlue.id, toAll.id]);
    const dm = msg('dm', { recipientMembershipId: s.b.id });
    await send(s.gameId, s.a.headers, dm);
    expect(await inbox(s.gameId, orga)).toContain(dm.id);
    expect((await send(s.gameId, orga, msg('team'))).statusCode).toBe(403);
  });

  it('renvoi depuis la file hors ligne sans doublon', async () => {
    const s = await scenario();
    const m = msg('team');
    await send(s.gameId, s.a.headers, m);
    await send(s.gameId, s.a.headers, m);
    expect(await inbox(s.gameId, s.b.headers)).toEqual([m.id]);
    expect((await send(s.gameId, s.b.headers, m)).statusCode).toBe(409);
  });

  it('accusé de lecture renvoyé à l\'émetteur, une seule fois, et jamais pour un message invisible', async () => {
    const s = await scenario();
    const ca = await client(s.a.headers);
    const m = msg('team');
    await send(s.gameId, s.a.headers, m);
    const read = (h: Headers) => app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages/read`, headers: h, payload: { ids: [m.id] } });
    expect((await read(s.b.headers)).statusCode).toBe(204);
    await read(s.b.headers);
    await read(s.r.headers);
    await settle();
    expect(ca.of('message:read')).toEqual([{ messageId: m.id, membershipId: s.b.id }]);
    const [stored] = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/messages`, headers: s.a.headers })).json();
    expect(stored.readBy).toEqual([s.b.id]);
  });
});

const order = (over: Record<string, unknown> = {}) => ({ id: randomUUID(), body: 'Tenez la crête', ...over });
const give = (gameId: string, h: Headers, body: object) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/orders`, headers: h, payload: body });

describe('ordres (§4.9)', () => {
  it('un ordre à la section descend aux groupes, avec accusé de réception vers l\'émetteur', async () => {
    const s = await scenario();
    const ccpt = await client(s.cpt.headers);
    const cb = await client(s.b.headers);
    const ccdt = await client(s.cdt.headers);
    const o = order({ unitId: s.S });
    const res = await give(s.gameId, s.cpt.headers, o);
    expect(res.statusCode).toBe(200);
    expect(res.json().recipients.map((r: { membershipId: string }) => r.membershipId).sort()).toEqual([s.sl.id, s.a.id, s.b.id].sort());
    await settle();
    expect(cb.of('order:new').map((x) => x.id)).toEqual([o.id]);
    expect(ccdt.of('order:new')).toEqual([]);

    const ack = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/orders/${o.id}/ack`, headers: s.b.headers });
    expect(ack.statusCode).toBe(204);
    await settle();
    expect(ccpt.of('order:ack').map((x) => x.membershipId)).toEqual([s.b.id]);
    const mine = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/orders`, headers: s.cpt.headers })).json();
    expect(mine[0].recipients.find((r: { membershipId: string }) => r.membershipId === s.b.id).ackAt).not.toBeNull();
  });

  it('droits : pas d\'ordre hors de sa branche, ni par un simple joueur ; l\'orga ordonne à une équipe', async () => {
    const s = await scenario();
    expect((await give(s.gameId, s.sl.headers, order({ unitId: s.G2 }))).statusCode).toBe(403);
    expect((await give(s.gameId, s.a.headers, order({ unitId: s.G1 }))).statusCode).toBe(403);
    expect((await give(s.gameId, s.cpt.headers, order())).statusCode).toBe(403);
    const all = await give(s.gameId, orga, order({ teamId: s.blueId }));
    expect(all.json().recipients).toHaveLength(5);
    // Un non-destinataire ne peut ni lire ni accuser réception.
    const o = (await give(s.gameId, s.sl.headers, order({ unitId: s.G1 }))).json();
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/orders`, headers: s.b.headers })).json().map((x: { id: string }) => x.id)).toEqual([all.json().id]);
    expect((await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/orders/${o.id}/ack`, headers: s.r.headers })).statusCode).toBe(404);
  });
});

describe('arrêt de jeu (D142)', () => {
  const stop = (gameId: string, h: Headers, body: object) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/stop`, headers: h, payload: body });
  const status = (gameId: string, to: string) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/status`, headers: orga, payload: { status: to } });
  const orders = async (gameId: string, h: Headers) => (await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/orders`, headers: h })).json();

  it('pause la partie, prévient les deux équipes et les Marshalls, suit les accusés, puis s\'efface à la reprise', async () => {
    const s = await scenario();
    const token = (await createInvite(app, orga, s.gameId, { marshal: true, level: 5 })).json().token;
    const marshal = (await join(app, token, 'Arbitre')).headers!;
    const body = { id: randomUUID(), body: 'Arrêt de jeu.' };
    expect((await stop(s.gameId, orga, body)).statusCode).toBe(409);
    await status(s.gameId, 'running');
    const [blue, red, mp] = [await client(s.a.headers), await client(s.r.headers), await client(marshal)];
    expect((await stop(s.gameId, s.cdt.headers, body)).statusCode).toBe(403);

    const res = await stop(s.gameId, orga, body);
    expect(res.json()).toMatchObject({ kind: 'stop', teamId: null, body: 'Arrêt de jeu.' });
    expect(res.json().recipients).toHaveLength(7);
    await settle();
    for (const c of [blue, red, mp]) {
      expect(c.of('order:new').map((o) => o.kind)).toEqual(['stop']);
      expect(c.of('game:status').at(-1).status).toBe('paused');
    }
    const ack = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/orders/${body.id}/ack`, headers: s.r.headers });
    expect(ack.statusCode).toBe(204);
    expect((await orders(s.gameId, orga)).at(-1).recipients.filter((r: { ackAt: string | null }) => r.ackAt)).toHaveLength(1);

    // Le jeu reprend : plus rien à accuser ; le même envoi refait ne remet pas en pause.
    expect((await status(s.gameId, 'running')).statusCode).toBe(200);
    expect((await orders(s.gameId, s.a.headers)).at(-1).kind).toBe('stopEnded');
    expect((await stop(s.gameId, orga, body)).json().kind).toBe('stopEnded');
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}`, headers: orga })).json().status).toBe('running');
  });
});

describe('ordres dans une discussion (D122)', () => {
  const giveIn = (gameId: string, h: Headers, body: object) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/channel-orders`, headers: h, payload: body });
  const list = async (gameId: string, h: Headers) =>
    ((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/orders`, headers: h })).json() as Array<{ id: string }>).map((o) => o.id);

  it('en équipe : les subordonnés accusent, personne d\'autre ne le voit', async () => {
    const s = await scenario();
    const ccdt = await client(s.cdt.headers);
    const cr = await client(s.r.headers);
    const o = order({ channel: 'team' });
    const res = await giveIn(s.gameId, s.cpt.headers, o);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ channel: 'team', unitId: null });
    expect(res.json().recipients.map((r: { membershipId: string }) => r.membershipId).sort()).toEqual([s.sl.id, s.a.id, s.b.id].sort());
    expect((await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/orders/${o.id}/ack`, headers: s.a.headers })).statusCode).toBe(204);
    await settle();
    expect(JSON.stringify(ccdt.received)).not.toContain(o.id);
    expect(await list(s.gameId, s.cdt.headers)).toEqual([]);
    expect(JSON.stringify(cr.received)).not.toContain(o.id);
    expect(await list(s.gameId, s.r.headers)).toEqual([]);
    // Renvoi depuis la file hors ligne : pas de doublon.
    expect((await giveIn(s.gameId, s.cpt.headers, o)).statusCode).toBe(200);
    expect(await list(s.gameId, s.a.headers)).toEqual([o.id]);
  });

  it('en équipe : un chef de groupe ne vise que son groupe ; le commandant choisit les groupes (D123)', async () => {
    const s = await scenario();
    const ids = (r: { json: () => { recipients: Array<{ membershipId: string }> } }) => r.json().recipients.map((x) => x.membershipId);
    const cb = await client(s.b.headers);
    const mine = order({ channel: 'team' });
    expect(ids(await giveIn(s.gameId, s.sl.headers, mine))).toEqual([s.a.id]);
    const picked = order({ channel: 'team', unitIds: [s.G1] });
    expect(ids(await giveIn(s.gameId, s.cdt.headers, picked)).sort()).toEqual([s.sl.id, s.a.id].sort());
    await settle();
    expect(cb.of('order:new')).toEqual([]);
    expect(await list(s.gameId, s.b.headers)).toEqual([]);
    expect((await giveIn(s.gameId, s.sl.headers, order({ channel: 'team', unitIds: [null] }))).statusCode).toBe(400);
  });

  it('escouade et privé : personne d\'autre ne le lit ; refus sans subordonné', async () => {
    const s = await scenario();
    const inUnit = order({ channel: 'unit' });
    const dm = order({ channel: 'dm', recipientMembershipId: s.b.id });
    expect((await giveIn(s.gameId, s.sl.headers, inUnit)).json().recipients.map((r: { membershipId: string }) => r.membershipId)).toEqual([s.a.id]);
    expect((await giveIn(s.gameId, s.cdt.headers, dm)).statusCode).toBe(200);
    expect(await list(s.gameId, s.b.headers)).toEqual([dm.id]);
    expect(await list(s.gameId, s.a.headers)).toEqual([inUnit.id]);
    expect((await giveIn(s.gameId, s.a.headers, order({ channel: 'unit' }))).statusCode).toBe(403);
    expect((await giveIn(s.gameId, s.sl.headers, order({ channel: 'command' }))).statusCode).toBe(403);
    expect((await giveIn(s.gameId, s.cpt.headers, order({ channel: 'command' }))).statusCode).toBe(400);
    expect((await giveIn(s.gameId, s.cdt.headers, order({ channel: 'dm', recipientMembershipId: s.r.id }))).statusCode).toBe(400);
  });
});

describe('messages rapides', () => {
  it('liste par défaut, puis réglée par l\'orga', async () => {
    const s = await scenario();
    const g = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}`, headers: orga })).json();
    expect(g.quickMessages).toContain('Besoin médic');
    await app.inject({ method: 'PATCH', url: `/api/v1/games/${s.gameId}`, headers: orga, payload: { quickMessages: ['Objectif pris'] } });
    const g2 = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}`, headers: orga })).json();
    expect(g2.quickMessages).toEqual(['Objectif pris']);
  });
});

describe('limites de débit (D47)', () => {
  it('comptées par session : un bavard bloqué ne bloque pas le reste du terrain (même IP)', async () => {
    const s = await scenario();
    const codes: number[] = [];
    for (let i = 0; i < 61; i++) codes.push((await send(s.gameId, s.a.headers, msg('team'))).statusCode);
    expect(codes.at(-1)).toBe(429);
    expect((await send(s.gameId, s.b.headers, msg('team'))).statusCode).toBe(200);
  });
});
