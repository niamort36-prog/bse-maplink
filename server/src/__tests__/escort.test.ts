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
  app.escort.stop(); // la boucle est menée à la main, horloge comprise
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
/** Pose la position de l'escorté directement (le filtre anti-saut du GPS n'est pas le sujet ici). */
async function place(gameId: string, membershipId: string, lon: number) {
  await app.db.execute(sql`insert into positions (membership_id, game_id, point, recorded_at)
    values (${membershipId}, ${gameId}, ST_SetSRID(ST_MakePoint(${lon}, 48.8503), 4326), now())
    on conflict (membership_id) do update set point = excluded.point, recorded_at = now()`);
}
/** Carré de ~70 m dont le coin sud-ouest est (lon, lat). */
const square = (lon: number, lat: number) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + 0.001, lat], [lon + 0.001, lat + 0.0006], [lon, lat + 0.0006], [lon, lat]]] });

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const invite = async (teamId: string) => (await createInvite(app, orga, ids.gameId, { teamId, level: 5 })).json().token as string;
  const vip = (await join(app, await invite(ids.blueId), 'Colis')).headers!;
  const red = (await join(app, await invite(ids.redId), 'Rouge')).headers!;
  const me = async (h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().membershipId as string;
  const zone = async (name: string, lon: number) =>
    (await app.inject({ method: 'POST', url: `${G(ids)}/zones`, headers: orga, payload: { name, shape: 'polygon', type: 'objective', geometry: square(lon, 48.85) } })).json().id as string;
  const rules = (body: object) => app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: body });
  const state = async (h: Headers) => (await app.inject({ method: 'GET', url: `${G(ids)}/escort-state`, headers: h })).json();
  return { ...ids, vip, red, vipId: await me(vip), zone, rules, state };
}

describe('escorte (D77)', () => {
  it("étapes dans l'ordre, temps à tenir avec pause hors zone, alertes adverses, victoire à l'arrivée", async () => {
    const s = await scenario();
    const a = await s.zone('Alpha', 2.35);
    const b = await s.zone('Bravo', 2.353);
    const fin = await s.zone('Arrivée', 2.356);
    // Nom de l'arrivée caché aux joueurs (D80) : alerte sans nom chez eux.
    await app.inject({ method: 'PATCH', url: `${G(s)}/zones/${fin}`, headers: orga, payload: { style: { hideName: true } } });
    const res = await s.rules({
      modes: ['escort'],
      escortRules: { vipMembershipId: s.vipId, ordered: true, onVictory: 'end', steps: [{ zoneId: a, holdSec: 10, alertDone: true }, { zoneId: b, holdSec: 0, alertEnemies: false, alertDone: true }, { zoneId: fin, holdSec: 5, alertDone: true }] },
    });
    expect(res.statusCode).toBe(200);
    // Une zone inconnue ou en double est refusée.
    expect((await s.rules({ escortRules: { vipMembershipId: s.vipId, steps: [{ zoneId: a }, { zoneId: a }] } })).statusCode).toBe(400);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cv = await client(s.vip);
    const cr = await client(s.red);
    const at = (lon: number) => place(s.gameId, s.vipId, lon);
    const t0 = Date.now();
    let t = t0;
    const tick = async (ms: number) => {
      t += ms;
      await runTick(app.escort, t);
    };

    // Bravo d'abord : hors ordre, rien ne compte.
    await at(2.3535);
    await tick(0);
    await tick(3000);
    expect((await s.state(s.vip)).steps[1].done).toBe(false);
    // Alpha : 5 s, sortie (pause), retour, 5 s de plus : validée.
    await at(2.3505);
    await tick(1000);
    await tick(4000);
    expect((await s.state(s.vip)).steps[0].progressMs).toBe(5000);
    await at(2.352);
    await tick(5000);
    const paused = await s.state(s.vip);
    expect(paused.steps[0].progressMs).toBe(5000);
    expect(paused.paused).toBe('outside');
    await at(2.3505);
    await tick(1000);
    await tick(6000);
    expect((await s.state(s.vip)).steps[0].done).toBe(true);
    // Les adversaires ont été prévenus de l'entrée dans Alpha, pas de Bravo (étape discrète).
    await settle();
    const redAlerts = cr.of('zone:alert').map((x: { zoneName: string }) => x.zoneName);
    expect(redAlerts).toContain('Alpha');
    // Option « alerte fin du temps » : Alpha tenue 10 s est annoncée ; Bravo (sans temps) et l'arrivée (victoire) non.
    const held = (c: { of: (e: string) => Array<{ message: string }> }) => c.of('zone:alert').filter((x) => x.message.includes('temps tenu'));
    expect(held(cr).map((x) => x.message)).toEqual(['Escorte : temps tenu dans « Alpha »']);
    expect(held(cv)).toHaveLength(1);
    expect(redAlerts).not.toContain('Bravo');
    // Vu par les adversaires : ni l'escorté ni l'avancement ; l'étape discrète reste inconnue.
    const enemyView = await s.state(s.red);
    expect(enemyView.vip).toBeNull();
    expect(enemyView.steps.map((x: { progressMs: number | null }) => x.progressMs)).toEqual([null, null, null]);
    expect(enemyView.steps[1].done).toBeNull();
    expect(JSON.stringify(cr.of('escort:update'))).not.toContain(s.vipId);
    // Bravo (0 s), puis l'arrivée : touché, l'avancement s'arrête.
    await at(2.3535);
    await tick(1000);
    await tick(1000);
    expect((await s.state(s.vip)).steps[1].done).toBe(true);
    await at(2.3565);
    await tick(1000);
    expect((await emit(cv.socket, 'status', { status: 'hit' })).ok).toBe(true);
    await settle(150);
    await tick(10_000);
    const hit = await s.state(orga);
    expect(hit.paused).toBe('hit');
    expect(hit.steps[2].progressMs).toBe(1000); // la seconde d'avant le touché, pas plus
    await emit(cv.socket, 'status', { status: 'alive' });
    await settle(150);
    await tick(3000);
    await tick(3000);
    await settle();
    expect(JSON.stringify(cr.received)).not.toContain('Arrivée');
    expect(JSON.stringify(cv.received)).not.toContain('Arrivée');
    expect(cr.of('zone:alert').find((x: { zoneId: string }) => x.zoneId === fin)).toMatchObject({ zoneName: '', message: 'Escorte : étape atteinte' });
    expect(held(cr)).toHaveLength(1);
    const won = await s.state(s.red);
    expect(won.victory).toMatchObject({ side: 'attackers', teamId: s.blueId, reason: 'arrived' });
    expect((await app.inject({ method: 'GET', url: G(s), headers: orga })).json().status).toBe('ended');
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['escort_enter', 'escort_step', 'escort_victory']));
  });

  it("sans ordre : n'importe quelle étape, l'arrivée en dernier ; temps écoulé ou partie terminée : la défense gagne", async () => {
    const s = await scenario();
    const a = await s.zone('Alpha', 2.35);
    const b = await s.zone('Bravo', 2.353);
    const fin = await s.zone('Arrivée', 2.356);
    await s.rules({ modes: ['escort'], escortRules: { vipMembershipId: s.vipId, ordered: false, timeLimitMin: 1, steps: [{ zoneId: a }, { zoneId: b }, { zoneId: fin }] } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cv = await client(s.vip);
    const at = (lon: number) => place(s.gameId, s.vipId, lon);
    let t = Date.now();
    const tick = async (ms: number) => runTick(app.escort, (t += ms));
    // L'arrivée d'abord : pas encore.
    await at(2.3565);
    await tick(0);
    await tick(1000);
    expect((await s.state(orga)).steps[2].done).toBe(false);
    // Bravo avant Alpha : accepté.
    await at(2.3535);
    await tick(1000);
    expect((await s.state(orga)).steps[1].done).toBe(true);
    // Le temps de jeu atteint la minute : la défense (Rouges) gagne, la partie continue (prévenir).
    for (let i = 0; i < 13; i++) await tick(5000);
    expect((await s.state(orga)).victory).toMatchObject({ side: 'defenders', teamId: s.redId, reason: 'time' });
    expect((await app.inject({ method: 'GET', url: G(s), headers: orga })).json().status).toBe('running');
    // Remise à zéro, puis fin de partie par l'orga sans arrivée : la défense gagne.
    expect((await app.inject({ method: 'POST', url: `${G(s)}/escort/reset`, headers: orga })).json()).toMatchObject({ victory: null, playedMs: 0 });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'ended' } });
    expect((await s.state(orga)).victory).toMatchObject({ side: 'defenders', reason: 'ended' });
  });
});
