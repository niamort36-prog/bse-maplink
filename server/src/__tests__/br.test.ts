import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { sql } from 'drizzle-orm';
import { createInvite, type Headers, join, newOrga, openGameWithTeams, runTick, testApp } from './helpers.js';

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
  app.br.stop(); // la boucle est menée à la main, horloge comprise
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
  return { socket, received, of: (event: string) => received.filter((r) => r.event === event).map((r) => r.data) };
}
const emit = (socket: Socket, event: string, data: object) => new Promise<{ ok: boolean }>((resolve) => socket.emit(event, data, resolve));
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const G = (s: { gameId: string }) => `/api/v1/games/${s.gameId}`;
const CENTER: [number, number] = [2.35, 48.85];
/** Point à `m` mètres à l'est du centre. */
const east = (m: number) => CENTER[0] + m / (111_320 * Math.cos((CENTER[1] * Math.PI) / 180));
async function place(gameId: string, membershipId: string, lon: number) {
  await app.db.execute(sql`insert into positions (membership_id, game_id, point, recorded_at)
    values (${membershipId}, ${gameId}, ST_SetSRID(ST_MakePoint(${lon}, ${CENTER[1]}), 4326), now())
    on conflict (membership_id) do update set point = excluded.point, recorded_at = now()`);
}

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
  const me = async (h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().membershipId as string;
  const b1 = (await join(app, await invite(ids.blueId), 'Bleu-1')).headers!;
  const b2 = (await join(app, await invite(ids.blueId), 'Bleu-2')).headers!;
  const r1 = (await join(app, await invite(ids.redId), 'Rouge-1')).headers!;
  const rules = (body: object) => app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: body });
  const state = async (h: Headers) => (await app.inject({ method: 'GET', url: `${G(ids)}/br-state`, headers: h })).json();
  const status = async () => (await app.inject({ method: 'GET', url: G(ids), headers: orga })).json().status as string;
  let t = Date.now();
  const tick = async (ms: number) => {
    t += ms;
    await runTick(app.br, t);
  };
  return { ...ids, b1, b2, r1, b1Id: await me(b1), b2Id: await me(b2), r1Id: await me(r1), rules, state, status, tick };
}

describe('Battle Royale (D99)', () => {
  it('hors zone : avertissement au seul joueur, retour qui remet le compte à zéro, élimination, victoire d\'équipe et fin de partie', async () => {
    const s = await scenario();
    expect((await s.rules({ brRules: { startRadiusM: 50, endRadiusM: 100 } })).statusCode).toBe(400);
    const ok = await s.rules({ modes: ['br'], brRules: { center: CENTER, startRadiusM: 200, endRadiusM: 20, startDelayMin: 10, graceSec: 5, warnSec: 60 } });
    expect(ok.statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cr = await client(s.r1);
    const cb = await client(s.b1);
    for (const id of [s.b1Id, s.b2Id, s.r1Id]) await place(s.gameId, id, east(50));
    await s.tick(0);
    let st = await s.state(s.r1);
    expect(st.seed).not.toBeNull();
    expect(st).toMatchObject({ sides: 2, aliveSides: 2, alivePlayers: 3, members: null, me: { eliminated: false, eliminateAt: null } });

    // Rouge-1 sort : prévenu (lui seul), 3 s dehors, revient : le compte repart de zéro.
    await place(s.gameId, s.r1Id, east(400));
    await s.tick(1000);
    await s.tick(1000);
    await s.tick(1000);
    await settle();
    const warn = cr.of('br:warning');
    expect(warn[0]).toMatchObject({ outside: true, graceSec: 5 });
    expect(cb.of('br:warning')).toEqual([]);
    expect((await s.state(orga)).members.find((m: { membershipId: string }) => m.membershipId === s.r1Id).outsideLeftSec).toBe(2);
    expect((await s.state(s.r1)).me.eliminateAt).not.toBeNull();
    await place(s.gameId, s.r1Id, east(50));
    await s.tick(1000);
    await settle();
    expect(cr.of('br:warning').at(-1)).toMatchObject({ outside: false });

    // Dehors de nouveau : éliminé après 5 s, statut « hors jeu », les Bleus gagnent, partie terminée.
    await place(s.gameId, s.r1Id, east(400));
    for (let i = 0; i < 4; i++) await s.tick(1000);
    expect((await s.state(orga)).alivePlayers).toBe(3);
    await s.tick(1000);
    await s.tick(1000);
    st = await s.state(orga);
    expect(st.members.find((m: { membershipId: string }) => m.membershipId === s.r1Id)).toMatchObject({ reason: 'zone' });
    expect(st.victory).toMatchObject({ teamId: s.blueId, name: 'Bleus', reason: 'last' });
    expect(await s.status()).toBe('ended');
    const [r1] = (await app.db.execute(sql`select status from memberships where id = ${s.r1Id}`)) as unknown as Array<{ status: string }>;
    expect(r1!.status).toBe('out');
    await settle();
    expect(cr.of('zone:alert').map((x: { message: string }) => x.message)).toContain('Battle Royale : vous êtes éliminé (resté trop longtemps hors zone)');
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json() as Array<{ type: string }>;
    expect(journal.map((e) => e.type)).toEqual(expect.arrayContaining(['br_started', 'br_eliminated', 'br_victory']));
  });

  it('solo : les coéquipiers ne se voient plus, « hors jeu » élimine, l\'orga remet en jeu, dernier joueur vainqueur', async () => {
    const s = await scenario();
    const cb1 = await client(s.b1);
    expect((await s.rules({ modes: ['br'], brRules: { solo: true, center: CENTER, startRadiusM: 500, graceSec: 30, onVictory: 'notify' } })).statusCode).toBe(200);
    await settle();
    // Les joueurs sont reconnectés pour une photo live sans leurs coéquipiers.
    expect(cb1.socket.connected).toBe(false);
    const b1 = await client(s.b1);
    const b2 = await client(s.b2);
    await settle();
    const snap = b1.of('snapshot')[0] as { members: Array<{ membershipId: string }> };
    expect(snap.members.map((m) => m.membershipId)).toEqual([s.b1Id]);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    await emit(b2.socket, 'position', { lon: east(10), lat: CENTER[1], accuracy: 5 });
    await settle();
    expect(b1.of('member:position')).toEqual([]);

    for (const id of [s.b1Id, s.b2Id, s.r1Id]) await place(s.gameId, id, east(10));
    await s.tick(0);
    expect(await s.state(orga)).toMatchObject({ sides: 3, aliveSides: 3 });
    // Bleu-2 se déclare hors jeu : éliminé ; il ne peut pas revenir seul.
    await emit(b2.socket, 'status', { status: 'out' });
    await s.tick(1000);
    expect((await s.state(s.b2)).me.eliminated).toBe(true);
    await emit(b2.socket, 'status', { status: 'alive' });
    await s.tick(1000);
    const [row] = (await app.db.execute(sql`select status from memberships where id = ${s.b2Id}`)) as unknown as Array<{ status: string }>;
    expect(row!.status).toBe('out');
    // L'orga le remet en jeu.
    const revived = await app.inject({ method: 'POST', url: `${G(s)}/br/revive`, headers: orga, payload: { membershipId: s.b2Id } });
    expect(revived.statusCode).toBe(200);
    expect(revived.json().alivePlayers).toBe(3);
    // L'orga élimine Rouge-1 puis Bleu-2 : Bleu-1 gagne seul, la partie continue (notify).
    await app.inject({ method: 'POST', url: `${G(s)}/br/eliminate`, headers: orga, payload: { membershipId: s.r1Id } });
    await app.inject({ method: 'POST', url: `${G(s)}/br/eliminate`, headers: orga, payload: { membershipId: s.b2Id } });
    await s.tick(1000);
    expect((await s.state(s.b1)).victory).toMatchObject({ membershipId: s.b1Id, name: 'Bleu-1', reason: 'last' });
    expect(await s.status()).toBe('running');
    // Un joueur ne peut pas arbitrer.
    expect((await app.inject({ method: 'POST', url: `${G(s)}/br/reset`, headers: s.b1 })).statusCode).toBe(404);
    // Remise à zéro : tout le monde revient en jeu, nouvelle graine au prochain pas.
    const reset = (await app.inject({ method: 'POST', url: `${G(s)}/br/reset`, headers: orga })).json();
    expect(reset).toMatchObject({ seed: null, victory: null, alivePlayers: 3 });
  });

  it('l\'orga choisit ce que voient les joueurs : effectifs cachés, éliminations annoncées ou non', async () => {
    const s = await scenario();
    await s.rules({ modes: ['br'], brRules: { center: CENTER, startRadiusM: 500, onVictory: 'notify', showAlive: false, announceEliminations: true } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cb = await client(s.b1);
    await s.tick(0);
    // Effectifs cachés aux joueurs, pas à l'orga (ni dans la route, ni en direct).
    expect(await s.state(s.b1)).toMatchObject({ sides: null, aliveSides: null, alivePlayers: null });
    expect((await s.state(orga)).alivePlayers).toBe(3);
    await app.inject({ method: 'POST', url: `${G(s)}/br/eliminate`, headers: orga, payload: { membershipId: s.r1Id } });
    await settle();
    expect(cb.of('br:update').at(-1)).toMatchObject({ aliveSides: null, alivePlayers: null });
    // Annonce nominative, sans le nombre restant puisqu'il est caché.
    expect(cb.of('zone:alert').map((x: { message: string }) => x.message)).toContain('Battle Royale : Rouge-1 est éliminé');
    // Annonces coupées : plus rien aux joueurs.
    await s.rules({ brRules: { center: CENTER, startRadiusM: 500, onVictory: 'notify', showAlive: true, announceEliminations: false } });
    const before = cb.of('zone:alert').length;
    await emit((await client(s.b2)).socket, 'status', { status: 'out' });
    await s.tick(1000);
    await settle();
    expect(cb.of('zone:alert').slice(before).filter((x: { message: string }) => x.message.includes('éliminé'))).toEqual([]);
    expect((await s.state(s.b1)).alivePlayers).toBe(1);
  });

  it('quadrillage : seule une zone « quadrillage » de la partie est admise ; elle part avec l\'état', async () => {
    const s = await scenario();
    const rect = { type: 'Polygon', coordinates: [[[2.35, 48.85], [2.354, 48.85], [2.354, 48.847], [2.35, 48.847], [2.35, 48.85]]] };
    const plain = (await app.inject({ method: 'POST', url: `${G(s)}/zones`, headers: orga, payload: { name: 'Z', shape: 'rectangle', type: 'visual', geometry: rect } })).json().id;
    const grid = (await app.inject({ method: 'POST', url: `${G(s)}/zones`, headers: orga, payload: { name: 'Q', shape: 'rectangle', type: 'grid', geometry: rect, style: { gridSize: 100, fillOpacity: 0 } } })).json().id;
    expect((await s.rules({ brRules: { shape: 'grid', gridZoneId: plain } })).statusCode).toBe(400);
    expect((await s.rules({ modes: ['br'], brRules: { shape: 'grid', gridZoneId: grid } })).statusCode).toBe(200);
    const st = await s.state(s.b1);
    expect(st.grid.size).toBe(100);
    expect(st.grid.ring).toHaveLength(5);
  });
});
