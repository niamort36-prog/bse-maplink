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
  app.rush.stop(); // la boucle est menée à la main, horloge comprise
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
const settle = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const G = (s: { gameId: string }) => `/api/v1/games/${s.gameId}`;
async function place(gameId: string, membershipId: string, lon: number) {
  await app.db.execute(sql`insert into positions (membership_id, game_id, point, recorded_at)
    values (${membershipId}, ${gameId}, ST_SetSRID(ST_MakePoint(${lon}, 48.8503), 4326), now())
    on conflict (membership_id) do update set point = excluded.point, recorded_at = now()`);
}
const square = (lon: number, lat: number) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + 0.001, lat], [lon + 0.001, lat + 0.0006], [lon, lat + 0.0006], [lon, lat]]] });

async function scenario() {
  const ids = await openGameWithTeams(app, orga);
  const invite = async (teamId: string, level = 5) => (await createInvite(app, orga, ids.gameId, { teamId, level })).json().token as string;
  const me = async (h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().membershipId as string;
  const b1 = (await join(app, await invite(ids.blueId), 'Bleu-1')).headers!;
  const b2 = (await join(app, await invite(ids.blueId), 'Bleu-2')).headers!;
  const r1 = (await join(app, await invite(ids.redId), 'Rouge-1')).headers!;
  const zone = async (name: string, lon: number) =>
    (await app.inject({ method: 'POST', url: `${G(ids)}/zones`, headers: orga, payload: { name, shape: 'polygon', type: 'objective', geometry: square(lon, 48.85) } })).json().id as string;
  const rules = (body: object) => app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: body });
  const state = async (h: Headers) => (await app.inject({ method: 'GET', url: `${G(ids)}/rush-state`, headers: h })).json();
  return { ...ids, b1, b2, r1, b1Id: await me(b1), b2Id: await me(b2), r1Id: await me(r1), zone, rules, state };
}

describe('Ruée (D87)', () => {
  it('barre selon les effectifs, secteur pris pour de bon, défenseurs prévenus, victoire et points de commandement', async () => {
    const s = await scenario();
    const base = await s.zone('Base bleue', 2.344);
    const a = await s.zone('Alpha', 2.35);
    const b = await s.zone('Bravo', 2.353);
    // Une ligne ou une zone en double est refusée.
    expect((await s.rules({ rushRules: { attackerTeamId: s.blueId, sectors: [{ zoneId: a }, { zoneId: a }] } })).statusCode).toBe(400);
    expect((await s.rules({ rushRules: { attackerTeamId: s.blueId, baseZoneId: a, sectors: [{ zoneId: a }] } })).statusCode).toBe(400);
    const ok = await s.rules({
      modes: ['rush'],
      rushRules: { attackerTeamId: s.blueId, baseZoneId: base, sectors: [{ zoneId: a }, { zoneId: b }], captureSec: 10, maxMultiplier: 2, onVictory: 'end' },
      commandRules: { enabled: true, rewards: { rushSector: 40 } },
    });
    expect(ok.statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cr = await client(s.r1);
    let t = Date.now();
    const tick = async (ms: number) => {
      t += ms;
      await runTick(app.rush, t);
    };

    // Deux attaquants seuls dans Alpha : 2 × 1 s / 10 s par seconde.
    await place(s.gameId, s.b1Id, 2.3505);
    await place(s.gameId, s.b2Id, 2.3505);
    await tick(0);
    await tick(1000);
    await tick(1000);
    let st = await s.state(s.r1);
    expect(st.active).toEqual([a]);
    expect(st.sectors[0].progress).toBeCloseTo(0.4);
    expect(st.sectors[0].counts).toBeNull(); // les effectifs ne partent qu'à l'orga
    expect((await s.state(orga)).sectors[0].counts).toEqual({ attackers: 2, defenders: 0 });
    await settle();
    expect(cr.of('zone:alert').map((x: { message: string }) => x.message)).toContain('Ruée : « Alpha » est attaqué');

    // Un défenseur arrive : 2 contre 1, la barre avance moins vite.
    await place(s.gameId, s.r1Id, 2.3505);
    await tick(1000);
    expect((await s.state(s.b1)).sectors[0].progress).toBeCloseTo(0.5);
    // Un attaquant touché ne compte plus : égalité, contesté.
    await app.db.execute(sql`update memberships set status = 'hit' where id = ${s.b2Id}`);
    await tick(1000);
    st = await s.state(s.b1);
    expect(st.sectors[0].progress).toBeCloseTo(0.5);
    expect(st.sectors[0].contested).toBe(true);
    // Le défenseur part : Alpha tombe en 5 s.
    await app.db.execute(sql`update memberships set status = 'alive' where id = ${s.b2Id}`);
    await place(s.gameId, s.r1Id, 2.36);
    for (let i = 0; i < 3; i++) await tick(1000);
    st = await s.state(s.r1);
    expect(st.sectors[0].capturedAt).not.toBeNull();
    expect(st.active).toEqual([b]);
    expect(st.sectors[1].progress).toBe(0);
    // Pris pour de bon : le défenseur revenu dans Alpha n'y change rien.
    await place(s.gameId, s.r1Id, 2.3505);
    await place(s.gameId, s.b1Id, 2.36);
    await place(s.gameId, s.b2Id, 2.36);
    await tick(1000);
    expect((await s.state(s.r1)).sectors[0].capturedAt).not.toBeNull();
    // Points de commandement gagnés par les attaquants.
    const cmd = (await app.inject({ method: 'GET', url: `${G(s)}/command`, headers: s.b1 })).json();
    expect(cmd.balances).toEqual([{ teamId: s.blueId, points: 40 }]);
    expect(cmd.ledger[0]).toMatchObject({ reason: 'rushSector', delta: 40, detail: 'Alpha' });

    // Bravo tombe : victoire, partie finie.
    await place(s.gameId, s.b1Id, 2.3535);
    for (let i = 0; i < 12; i++) await tick(1000);
    st = await s.state(orga);
    expect(st.victory).toMatchObject({ side: 'attackers', teamId: s.blueId, reason: 'captured' });
    expect((await app.inject({ method: 'GET', url: G(s), headers: orga })).json().status).toBe('ended');
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    const capture = journal.find((e: { type: string; payload: { zoneId?: string } }) => e.type === 'rush_captured' && e.payload.zoneId === a);
    expect(capture.payload).toMatchObject({ zoneId: a, zoneName: 'Alpha', teamId: s.blueId });
    expect(capture.payload.membershipIds.sort()).toEqual([s.b1Id, s.b2Id].sort());
  }, 20_000);

  it('ligne de deux secteurs : attaqués en même temps, le front n\'avance qu\'avec la ligne entière', async () => {
    const s = await scenario();
    const a = await s.zone('Alpha', 2.35);
    const b = await s.zone('Bravo', 2.353);
    const c = await s.zone('Charlie', 2.356);
    await s.rules({ modes: ['rush'], rushRules: { attackerTeamId: s.blueId, sectors: [{ zoneId: a }, { zoneId: b }, { zoneId: c, withPrevious: true }], captureSec: 5 } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cr = await client(s.r1);
    let t = Date.now();
    const tick = async (n: number) => {
      for (let i = 0; i < n; i++) {
        t += 1000;
        await runTick(app.rush, t);
      }
    };
    await place(s.gameId, s.b1Id, 2.3505);
    await tick(7);
    let st = await s.state(s.r1);
    expect(st).toMatchObject({ active: [b, c], line: 1, lines: 2 });
    expect(st.sectors.map((x: { line: number }) => x.line)).toEqual([0, 1, 1]);
    // Bravo et Charlie avancent en même temps.
    await place(s.gameId, s.b1Id, 2.3535);
    await place(s.gameId, s.b2Id, 2.3565);
    await place(s.gameId, s.r1Id, 2.3565);
    await tick(3);
    st = await s.state(s.r1);
    expect(st.sectors[1].progress).toBeGreaterThan(0.3);
    expect(st.sectors[2].contested).toBe(true);
    await tick(3);
    st = await s.state(s.r1);
    // Bravo pris, Charlie tient : la ligne n'est pas finie.
    expect(st.sectors[1].capturedAt).not.toBeNull();
    expect(st).toMatchObject({ active: [c], line: 1 });
    await settle();
    expect(cr.of('zone:alert').map((x: { message: string }) => x.message)).toContain('Ruée : « Bravo » est tombé. Encore 1 secteur(s) sur cette ligne');
    await place(s.gameId, s.r1Id, 2.36);
    await tick(6);
    st = await s.state(orga);
    expect(st.victory).toMatchObject({ side: 'attackers', reason: 'captured' });
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    const caps = journal.filter((e: { type: string }) => e.type === 'rush_captured').map((e: { payload: { zoneName: string; line: number; lineDone: boolean } }) => [e.payload.zoneName, e.payload.line, e.payload.lineDone]);
    expect(caps.reverse()).toEqual([['Alpha', 0, true], ['Bravo', 1, false], ['Charlie', 1, true]]);
  }, 20_000);

  it('arbitrage de l\'orga : secteur donné aux attaquants puis rendu à la défense, le front suit', async () => {
    const s = await scenario();
    const a = await s.zone('Alpha', 2.35);
    const b = await s.zone('Bravo', 2.353);
    await s.rules({ modes: ['rush'], rushRules: { attackerTeamId: s.blueId, sectors: [{ zoneId: a }, { zoneId: b }] }, commandRules: { enabled: true, rewards: { rushSector: 40 } } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const cr = await client(s.r1);
    const assign = (h: Headers, zoneId: string, side: string) => app.inject({ method: 'POST', url: `${G(s)}/rush/sectors/${zoneId}`, headers: h, payload: { side } });
    // Un joueur ne peut pas arbitrer.
    expect((await assign(s.b1, a, 'attackers')).statusCode).toBe(404); // comme toute route d'orga
    const given = await assign(orga, a, 'attackers');
    expect(given.statusCode).toBe(200);
    expect(given.json()).toMatchObject({ active: [b], line: 1 });
    // Sans points de commandement : ce n'est pas un objectif atteint.
    const cmd = (await app.inject({ method: 'GET', url: `${G(s)}/command`, headers: orga })).json();
    expect(cmd.ledger.filter((l: { reason: string }) => l.reason === 'rushSector')).toEqual([]);
    // Rendu à la défense : à reprendre, le front recule.
    const back = await assign(orga, a, 'defenders');
    expect(back.json()).toMatchObject({ active: [a], line: 0 });
    expect(back.json().sectors[0].capturedAt).toBeNull();
    await settle();
    const alerts = cr.of('zone:alert').map((x: { message: string }) => x.message);
    expect(alerts).toContain('Ruée : « Alpha » est donné aux attaquants par l\'orga, le front avance. Repli sur la ligne suivante');
    expect(alerts).toContain('Ruée : « Alpha » est rendu à la défense par l\'orga');
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type).slice(0, 2)).toEqual(['rush_returned', 'rush_captured']);
    expect(journal.find((e: { type: string }) => e.type === 'rush_captured').payload.forced).toBe(true);
    // Tout donner aux attaquants : victoire, puis plus d'arbitrage avant la remise à zéro.
    await assign(orga, a, 'attackers');
    expect((await assign(orga, b, 'attackers')).json().victory).toMatchObject({ side: 'attackers', reason: 'captured' });
    expect((await assign(orga, b, 'defenders')).statusCode).toBe(409);
    // Une zone hors Ruée est refusée.
    const other = await s.zone('Ailleurs', 2.36);
    await app.inject({ method: 'POST', url: `${G(s)}/rush/reset`, headers: orga });
    expect((await assign(orga, other, 'attackers')).statusCode).toBe(404);
  }, 20_000);

  it('limite de temps : la défense gagne', async () => {
    const s = await scenario();
    const a = await s.zone('Alpha', 2.35);
    await s.rules({ modes: ['rush'], rushRules: { attackerTeamId: s.blueId, sectors: [{ zoneId: a }], timeLimitMin: 1 } });
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    let t = Date.now();
    for (let i = 0; i < 14; i++) {
      t += 5000;
      await runTick(app.rush, t);
    }
    expect((await s.state(s.b1)).victory).toMatchObject({ side: 'defenders', teamId: s.redId, reason: 'time' });
  });
});

describe('économie de perks (D88)', () => {
  it('le perk coûte des points, seuls les grades qui dépensent lancent, l\'orga ajuste', async () => {
    const ids = await openGameWithTeams(app, orga);
    await app.inject({ method: 'POST', url: `${G(ids)}/status`, headers: orga, payload: { status: 'running' } });
    const invite = async (level: number) => (await createInvite(app, orga, ids.gameId, { teamId: ids.blueId, level })).json().token as string;
    const chief = (await join(app, await invite(2), 'Chef')).headers!;
    const grunt = (await join(app, await invite(5), 'Grouillot')).headers!;
    await app.inject({ method: 'PUT', url: `${G(ids)}/teams/${ids.blueId}/perks/jammer`, headers: orga, payload: { uses: null, allowedLevels: [2, 5], cooldownSec: 0 } });
    await app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: { commandRules: { enabled: true, startPoints: 10, costs: { jammer: 15 } } } });
    const launch = (h: Headers) => app.inject({ method: 'POST', url: `${G(ids)}/perks/jammer/activate`, headers: h, payload: { center: [2.35, 48.85] } });
    // Le grouillot n'est plus autorisé (commandant seul), le chef n'a pas assez.
    expect((await launch(grunt)).json().error.code).toBe('PERK_LEVEL');
    expect((await launch(chief)).json().error.code).toBe('PERK_POINTS');
    // L'orga donne 20 points : le chef lance, il reste 15.
    const adj = await app.inject({ method: 'POST', url: `${G(ids)}/command/adjust`, headers: orga, payload: { teamId: ids.blueId, delta: 20, note: 'Bonne conduite' } });
    expect(adj.statusCode).toBe(200);
    expect((await launch(chief)).statusCode).toBe(201);
    const cmd = (await app.inject({ method: 'GET', url: `${G(ids)}/command`, headers: grunt })).json();
    expect(cmd.balances).toEqual([{ teamId: ids.blueId, points: 15 }]);
    expect(cmd.ledger.map((e: { reason: string; delta: number }) => [e.reason, e.delta])).toEqual([['perk', -15], ['orga', 20]]);
    // Un joueur ne voit que son équipe ; un joueur ne peut pas ajuster.
    expect((await app.inject({ method: 'POST', url: `${G(ids)}/command/adjust`, headers: chief, payload: { teamId: ids.blueId, delta: 100 } })).statusCode).toBe(404);
    // Économie coupée : le perk redevient gratuit et la dotation décide à nouveau.
    await app.inject({ method: 'PATCH', url: G(ids), headers: orga, payload: { commandRules: { enabled: false } } });
    expect((await launch(grunt)).statusCode).toBe(201);
  });
});
