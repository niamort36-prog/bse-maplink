import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { io as connect, type Socket } from 'socket.io-client';
import { sql } from 'drizzle-orm';
import { createInvite, type Headers, join, newOrga, openGameWithTeams, runTick, testApp } from './helpers.js';

/** Fausse base Firebase de BSM : `GET /<session>/positions.json` et `/<session>/shots.json`. */
const bsm: Record<string, { positions?: object; shots?: Record<string, object> }> = {};
let fake: Server;
let app: FastifyInstance;
let base: string;
let orga: Headers;
const sockets: Socket[] = [];
const requests: string[] = [];

beforeAll(async () => {
  fake = createServer((req, res) => {
    requests.push(req.url ?? '');
    const m = /^\/([^/]+)\/(positions|shots)\.json/.exec(req.url ?? '');
    const data = m ? (bsm[decodeURIComponent(m[1]!)]?.[m[2] as 'positions' | 'shots'] ?? null) : null;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(data));
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
  const fa = fake.address();
  if (!fa || typeof fa === 'string') throw new Error('adresse inattendue');
  app = await testApp({ BSM_DB_URL: `http://127.0.0.1:${fa.port}` });
  app.mortars.stop(); // la boucle est menée à la main
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('adresse inattendue');
  base = `http://127.0.0.1:${addr.port}`;
  orga = await newOrga(app);
});
afterAll(async () => {
  sockets.forEach((s) => s.close());
  await app.close();
  fake.close();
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
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const G = (s: { gameId: string }) => `/api/v1/games/${s.gameId}`;
async function place(gameId: string, membershipId: string, lon: number, lat: number) {
  await app.db.execute(sql`insert into positions (membership_id, game_id, point, recorded_at)
    values (${membershipId}, ${gameId}, ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326), now())
    on conflict (membership_id) do update set point = excluded.point, recorded_at = now()`);
}

describe('BravoSierraMortar (D79)', () => {
  it("mortier montré à son équipe, trajectoire à l'équipe qui tire, impact à tous, alerte aux joueurs dans la zone", async () => {
    const s = await openGameWithTeams(app, orga);
    const invite = async (teamId: string, nick: string) => (await join(app, (await createInvite(app, orga, s.gameId, { teamId, level: 5 })).json().token, nick)).headers!;
    const blue = await invite(s.blueId, 'Servant');
    const red = await invite(s.redId, 'Cible');
    const redFar = await invite(s.redId, 'Loin');
    const me = async (h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().membershipId as string;
    const session = 'op-test-' + Date.now();
    // Session déjà jouée : un vieux tir ne doit déclencher aucune alerte.
    const t0 = Date.now();
    bsm[session] = {
      positions: { blue: { lat: 48.85, lng: 2.35 } },
      shots: { old: { role: 'blue', start: { lat: 48.85, lng: 2.35 }, end: { lat: 48.86, lng: 2.36 }, tnt: 1, time: 10, firedAt: t0 - 3_600_000, by: 'Vieux' } },
    };
    expect((await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { mortarLink: { enabled: true, session: 'pas/bon' } } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { mortarLink: { enabled: true, session, teams: { blue: s.blueId } } } })).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cb = await client(blue);
    const cr = await client(red);

    await runTick(app.mortars, t0);
    // Le mortier bleu : visible des Bleus, pas des Rouges.
    const blueView = (await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: blue })).json();
    expect(blueView.mortars).toEqual([expect.objectContaining({ bsmTeam: 'blue', teamId: s.blueId, position: [2.35, 48.85] })]);
    expect(blueView.shots).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: red })).json().mortars).toEqual([]);

    // Un tir part sur la position du joueur rouge (charge 2 : 40 m).
    await place(s.gameId, await me(red), 2.3601, 48.8601);
    await place(s.gameId, await me(redFar), 2.37, 48.87);
    bsm[session]!.shots = { ...bsm[session]!.shots, k1: { role: 'blue', start: { lat: 48.85, lng: 2.35 }, end: { lat: 48.86, lng: 2.36 }, tnt: 2, time: 8, firedAt: t0, by: 'Servant' } };
    await runTick(app.mortars, t0 + 2000);
    await settle();
    expect(cb.of('mortar:shot')).toEqual([expect.objectContaining({ start: [2.35, 48.85], end: [2.36, 48.86], radius: 40, by: 'Servant' })]);
    expect(cr.of('mortar:shot')).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: red })).json().shots).toEqual([]);
    expect(cr.of('zone:alert')).toEqual([]);

    // Impact (8 s après le tir) : le joueur dans la zone est prévenu, pas celui qui est loin.
    await runTick(app.mortars, t0 + 9000);
    await settle();
    expect(cr.of('zone:alert')).toEqual([expect.objectContaining({ message: 'Touché par un tir de mortier !' })]);
    const impact = cr.of('mortar:impact');
    expect(impact).toEqual([expect.objectContaining({ end: [2.36, 48.86], start: null, by: null })]);
    const redView = (await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: red })).json();
    expect(redView.shots).toEqual([expect.objectContaining({ start: null, radius: 40 })]);
    // L'orga voit le nombre de touchés et le journal donne les noms.
    const orgaView = (await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: orga })).json();
    expect(orgaView.shots[0].hits).toBe(1);
    expect(orgaView.sync.error).toBeNull();
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    const hit = journal.find((e: { type: string }) => e.type === 'mortar_impact');
    expect(hit.payload.hits.map((h: { name: string }) => h.name)).toEqual(['Cible']);
    // Le vieux tir n'a ni alerte ni affichage ; un tir n'est lu qu'une fois.
    await runTick(app.mortars, t0 + 12_000);
    expect((await app.inject({ method: 'GET', url: `${G(s)}/mortars`, headers: orga })).json().shots).toHaveLength(1);
    expect(requests.some((r) => r.includes('limitToLast'))).toBe(true);
  });

  it("option « touché » : le joueur passe au statut touché ; session introuvable : l'erreur est montrée à l'orga", async () => {
    const s = await openGameWithTeams(app, orga);
    const red = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.redId, level: 5 })).json().token, 'Cible')).headers!;
    const redId = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: red })).json().membershipId as string;
    const session = 'op-statut-' + Date.now();
    const t0 = Date.now();
    bsm[session] = { shots: { a: { role: 'red', start: { lat: 48.85, lng: 2.35 }, end: { lat: 48.86, lng: 2.36 }, time: 0, firedAt: t0 } } };
    await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { mortarLink: { enabled: true, session, teams: { red: s.redId }, hitSetsStatus: true } } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    await place(s.gameId, redId, 2.36, 48.86);
    await runTick(app.mortars, t0 + 100);
    await runTick(app.mortars, t0 + 2000);
    const members = (await app.inject({ method: 'GET', url: `${G(s)}/members`, headers: orga })).json();
    expect(members.find((m: { membershipId: string }) => m.membershipId === redId).status).toBe('hit');

    // Base injoignable : l'erreur remonte à l'orga.
    const broken = await openGameWithTeams(app, orga);
    await app.inject({ method: 'PATCH', url: G(broken), headers: orga, payload: { mortarLink: { enabled: true, session: 'inconnue' } } });
    const original = app.mortars.fetchBsm;
    app.mortars.fetchBsm = () => Promise.reject(new Error('BSM a répondu 401.'));
    const view = (await app.inject({ method: 'POST', url: `${G(broken)}/mortar-link/sync`, headers: orga })).json();
    app.mortars.fetchBsm = original;
    expect(view.sync.error).toBe('BSM a répondu 401.');
  });
});
