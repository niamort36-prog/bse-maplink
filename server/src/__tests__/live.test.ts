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

describe('cloisonnement des positions (§0.5, §9)', () => {
  it('un coéquipier et l\'orga reçoivent ma position ; l\'ennemi jamais, même dans les trames', async () => {
    const s = await scenario();
    const ca = await client(s.a);
    const cb = await client(s.b);
    const cr = await client(s.r);
    const co = await client(orga);
    expect((await emit(co.socket, 'orga:watch', { gameId: s.gameId })).ok).toBe(true);

    const ack = await emit(ca.socket, 'position', { lon: 2.35, lat: 48.85, accuracy: 6, heading: 90 });
    expect(ack.ok).toBe(true);
    await settle();

    expect(cb.of('member:position')).toEqual([expect.objectContaining({ membershipId: s.aId })]);
    expect(co.of('member:position')).toEqual([expect.objectContaining({ membershipId: s.aId })]);
    // Rien du tout chez l'ennemi : ni l'événement, ni l'identifiant dans aucune trame.
    expect(cr.of('member:position')).toEqual([]);
    expect(JSON.stringify(cr.received)).not.toContain(s.aId);
  });

  it('la photo initiale d\'un joueur ne contient que son équipe ; celle de l\'orga contient tout', async () => {
    const s = await scenario();
    const cr = await client(s.r);
    await settle();
    const snapshot = cr.of('snapshot')[0];
    expect(snapshot.members.map((m: { nickname: string }) => m.nickname)).toEqual(['Rouge-R']);
    expect(snapshot.teams).toHaveLength(1);

    const rest = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: s.a });
    expect(rest.json().members.map((m: { nickname: string }) => m.nickname).sort()).toEqual(['Bleu-A', 'Bleu-B']);
    const omni = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: orga });
    expect(omni.json().view).toBe('omniscient');
    expect(omni.json().members).toHaveLength(3);
    expect(omni.json().teams).toHaveLength(2);
  });

  it('un joueur ne peut pas regarder la partie en orga', async () => {
    const s = await scenario();
    const ca = await client(s.a);
    expect((await emit(ca.socket, 'orga:watch', { gameId: s.gameId })).ok).toBe(false);
  });

  it('un orga d\'une autre partie ne peut pas la regarder', async () => {
    const s = await scenario();
    const other = await client(await newOrga(app));
    expect((await emit(other.socket, 'orga:watch', { gameId: s.gameId })).ok).toBe(false);
  });
});

describe('positions et historique (§3.8, §7)', () => {
  it('enregistre la dernière position et l\'historique du replay', async () => {
    const s = await scenario();
    const res = await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: s.a, payload: { lon: 1.5, lat: 47.1 } });
    expect(res.json()).toEqual({ accepted: true });
    const rows = await app.db.execute(sql`select count(*)::int as n from position_history where membership_id = ${s.aId}`);
    expect(rows[0]?.n).toBe(1);
    const live = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: s.b })).json();
    expect(live.members.find((m: { membershipId: string }) => m.membershipId === s.aId).position).toMatchObject({ lon: 1.5, lat: 47.1 });
  });

  it('ignore les positions envoyées trop vite', async () => {
    const s = await scenario();
    const send = () => app.inject({ method: 'POST', url: '/api/v1/me/position', headers: s.a, payload: { lon: 1.5, lat: 47.1 } });
    expect((await send()).json().accepted).toBe(true);
    expect((await send()).json().accepted).toBe(false);
  });

  it('rejette une téléportation, prévient l\'orga, puis accepte un saut confirmé', async () => {
    const s = await scenario();
    const co = await client(orga);
    await emit(co.socket, 'orga:watch', { gameId: s.gameId });
    const send = (lat: number) => app.inject({ method: 'POST', url: '/api/v1/me/position', headers: s.a, payload: { lon: 1.5, lat } });
    await send(47);
    await settle(1100);
    expect((await send(48)).statusCode).toBe(422);
    await settle();
    expect(co.of('orga:alert')[0]).toMatchObject({ type: 'gps_anomaly', membershipId: s.aId });
    await settle(1100);
    // La position suivante confirme le saut : le premier relevé était le faux.
    expect((await send(48.0001)).json().accepted).toBe(true);
  });

  it('la trace hors ligne va à l\'historique, sans diffusion ni saut, et seulement pour la coupure', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const now = Date.now();
    await app.db.execute(
      sql`insert into position_history (game_id, membership_id, lon, lat, recorded_at) values (${s.gameId}, ${s.aId}, 1.5, 47.1, ${new Date(now - 120_000).toISOString()})`,
    );
    const points = [
      { lon: 1.5001, lat: 47.1, at: now - 100_000 },
      { lon: 1.5002, lat: 47.1, at: now - 90_000 },
      { lon: 9, lat: 47.1, at: now - 80_000 }, // saut impossible
      { lon: 1.5003, lat: 47.1, at: now + 60_000 }, // futur
    ];
    const ws = await emit(cb.socket, 'position:backlog', { points });
    expect(ws.ok).toBe(true); // b n'a pas d'ancre : ses points ne gênent personne
    const res = await app.inject({ method: 'POST', url: '/api/v1/me/position/backlog', headers: s.a, payload: { points } });
    expect(res.json()).toEqual({ accepted: 2 });
    const rows = await app.db.execute(sql`select count(*)::int as n from position_history where membership_id = ${s.aId} and offline`);
    expect(rows[0]?.n).toBe(2);
    await settle();
    expect(cb.of('member:position')).toEqual([]);
  });

  it('pas de suivi tant que la partie n\'est qu\'en brouillon', async () => {
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Brouillon' } })).json();
    const team = (await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/teams`, headers: orga, payload: { name: 'A' } })).json();
    await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/status`, headers: orga, payload: { status: 'open' } });
    const joined = await join(app, (await createInvite(app, orga, game.id, { teamId: team.id, level: 5 })).json().token);
    const p = joined.headers!;
    await app.inject({ method: 'POST', url: `/api/v1/games/${game.id}/status`, headers: orga, payload: { status: 'draft' } });
    const res = await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: p, payload: { lon: 1, lat: 47 } });
    expect(res.statusCode).toBe(409);
  });
});

describe('statuts, présence, arrivées, retrait', () => {
  it('le statut « médic demandé » part à l\'équipe et à l\'orga, pas à l\'ennemi', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const cr = await client(s.r);
    const ca = await client(s.a);
    expect((await emit(ca.socket, 'status', { status: 'medic' })).ok).toBe(true);
    await settle();
    expect(cb.of('member:status')).toEqual([{ membershipId: s.aId, status: 'medic' }]);
    expect(cr.of('member:status')).toEqual([]);
  });

  it('la présence change à la connexion et à la coupure, sans éjecter le membre', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const ca = await client(s.a);
    await settle();
    expect(cb.of('member:presence')).toContainEqual({ membershipId: s.aId, online: true });
    ca.socket.close();
    await settle();
    expect(cb.of('member:presence')).toContainEqual({ membershipId: s.aId, online: false });
    const live = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: s.b })).json();
    expect(live.members.some((m: { membershipId: string }) => m.membershipId === s.aId)).toBe(true);
  });

  it('un nouvel arrivant est annoncé à son équipe seulement', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const cr = await client(s.r);
    await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Bleu-C');
    await settle();
    expect(cb.of('member:joined').map((m) => m.nickname)).toEqual(['Bleu-C']);
    expect(cr.of('member:joined')).toEqual([]);
  });

  it('l\'orga retire un joueur : il est déconnecté et sa session ne marche plus', async () => {
    const s = await scenario();
    const cr = await client(s.r);
    const disconnected = new Promise((resolve) => cr.socket.on('disconnect', resolve));
    const res = await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/members/${s.rId}`, headers: orga });
    expect(res.statusCode).toBe(204);
    await disconnected;
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: s.r })).statusCode).toBe(401);
  });

  it('« Quitter » sort le joueur de la partie : plus de double en revenant (D63)', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const res = await app.inject({ method: 'POST', url: '/api/v1/me/logout', headers: s.a });
    expect(res.statusCode).toBe(204);
    await settle();
    expect(cb.of('member:removed')).toContainEqual({ membershipId: s.aId });
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: s.a })).statusCode).toBe(401);
    const live = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/live`, headers: orga })).json();
    expect(live.members.some((m: { membershipId: string }) => m.membershipId === s.aId)).toBe(false);
    const journal = (await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/journal`, headers: orga })).json();
    expect(JSON.stringify(journal)).toContain('player_left');
  });

  it('le passage en pause est diffusé à tous les membres', async () => {
    const s = await scenario();
    const cr = await client(s.r);
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'paused' } });
    await settle();
    expect(cr.of('game:status')).toEqual([{ gameId: s.gameId, status: 'paused' }]);
  });

  it('le joueur change son rôle : son équipe reçoit le nouveau symbole, pas l\'ennemi', async () => {
    const s = await scenario();
    const cb = await client(s.b);
    const cr = await client(s.r);
    const res = await app.inject({ method: 'PATCH', url: '/api/v1/me', headers: s.a, payload: { individualRole: 'medic', callsign: 'DOC' } });
    expect(res.json()).toMatchObject({ individualRole: 'medic', callsign: 'DOC' });
    await settle();
    expect(cb.of('member:updated')).toEqual([expect.objectContaining({ membershipId: s.aId, individualRole: 'medic', callsign: 'DOC' })]);
    expect(cr.of('member:updated')).toEqual([]);
  });
});
