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

describe('obus spéciaux (D171)', () => {
  const start = { lat: 48.84, lng: 2.35 };
  const end = { lat: 48.86, lng: 2.36 };

  /** Partie en cours et liée, un joueur par camp ; `shoot` fait tomber un obus tout de suite. */
  async function linked(emp?: object) {
    const s = await openGameWithTeams(app, orga);
    const session = `op-fx-${s.gameId.slice(0, 8)}`;
    bsm[session] = { shots: {} };
    const player = async (teamId: string, nick: string) => {
      const headers = (await join(app, (await createInvite(app, orga, s.gameId, { teamId, level: 5 })).json().token, nick)).headers!;
      return { headers, id: (await app.inject({ method: 'GET', url: '/api/v1/me', headers })).json().membershipId as string, ...(await client(headers)) };
    };
    const link = { enabled: true, session, teams: { blue: s.blueId, red: s.redId }, hitSetsStatus: true, ...(emp ? { emp } : {}) };
    expect((await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { mortarLink: link } })).statusCode).toBe(200);
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'running' } });
    const t0 = Date.now();
    const shoot = async (shot: object) => {
      bsm[session]!.shots = { k: { role: 'blue', start, end, tnt: 1, time: 0, firedAt: t0, by: 'Servant', ...shot } };
      await runTick(app.mortars, t0);
    };
    const status = async (id: string) =>
      (await app.inject({ method: 'GET', url: `${G(s)}/members`, headers: orga })).json().find((m: { membershipId: string }) => m.membershipId === id).status;
    return { s, session, t0, shoot, status, ally: await player(s.blueId, 'Allié'), enemy: await player(s.redId, 'Ennemi') };
  }
  const alerts = (p: { of: (e: string) => Array<{ message: string }> }) => p.of('zone:alert').map((a) => a.message);

  it('fumigène : personne n\'est touché', async () => {
    const g = await linked();
    await place(g.s.gameId, g.enemy.id, 2.36, 48.86);
    await g.shoot({ smoke: true });
    await settle();
    expect(alerts(g.enemy)).toEqual([]);
    expect(await g.status(g.enemy.id)).toBe('alive');
    expect((await app.inject({ method: 'GET', url: `${G(g.s)}/mortars`, headers: orga })).json().shots).toEqual([expect.objectContaining({ kind: 'smoke', hits: 0, endsAt: null })]);
  });

  it('toxique : prévenu en entrant, éliminé après le délai, alliés compris ; sortir à temps remet à zéro', async () => {
    const g = await linked();
    await place(g.s.gameId, g.ally.id, 2.36, 48.86);
    await place(g.s.gameId, g.enemy.id, 2.36, 48.86);
    await g.shoot({ fx: 'gas', radius: 40, dur: 180, delay: 20 });
    await settle();
    // Rien à l'impact, seulement l'avertissement, et la zone vue de tous.
    expect(alerts(g.ally)).toEqual(['Nuage toxique ! Sortez avant 20 s.']);
    expect(await g.status(g.enemy.id)).toBe('alive');
    expect((await app.inject({ method: 'GET', url: `${G(g.s)}/mortars`, headers: g.enemy.headers })).json().shots).toEqual([
      expect.objectContaining({ kind: 'gas', radius: 40, delaySec: 20, tail: null, endsAt: new Date(g.t0 + 180_000).toISOString() }),
    ]);

    // L'ennemi sort à 10 s puis revient : son compteur repart ; l'allié est resté.
    await place(g.s.gameId, g.enemy.id, 2.37, 48.86);
    await runTick(app.mortars, g.t0 + 10_000);
    await place(g.s.gameId, g.enemy.id, 2.36, 48.86);
    await runTick(app.mortars, g.t0 + 12_000);
    await runTick(app.mortars, g.t0 + 19_000);
    expect(await g.status(g.ally.id)).toBe('alive');
    await runTick(app.mortars, g.t0 + 21_000);
    await settle();
    expect(await g.status(g.ally.id)).toBe('out');
    expect(alerts(g.ally).at(-1)).toBe('Hors jeu : éliminé par le nuage toxique.');
    expect(await g.status(g.enemy.id)).toBe('alive');
    await runTick(app.mortars, g.t0 + 33_000);
    expect(await g.status(g.enemy.id)).toBe('out');
  });

  it('toxique avec du vent : la traînée tue, le côté au vent non ; pause et nettoyage arrêtent la zone', async () => {
    const g = await linked();
    // Vent du sud : traînée de 80 m vers le nord, large de 2 × 24 m.
    const tail = { lat: 48.86 + 80 / 111_320, lng: 2.36 };
    await place(g.s.gameId, g.enemy.id, 2.36, 48.86 + 95 / 111_320);
    await place(g.s.gameId, g.ally.id, 2.36, 48.86 - 35 / 111_320);
    await g.shoot({ fx: 'gas', radius: 24, dur: 180, delay: 5, tail });
    await app.inject({ method: 'POST', url: `${G(g.s)}/status`, headers: orga, payload: { status: 'paused' } });
    await runTick(app.mortars, g.t0 + 6_000);
    expect(await g.status(g.enemy.id)).toBe('alive');
    await app.inject({ method: 'POST', url: `${G(g.s)}/status`, headers: orga, payload: { status: 'running' } });
    await runTick(app.mortars, g.t0 + 7_000); // le compteur repart de zéro après la pause
    await runTick(app.mortars, g.t0 + 11_000);
    expect(await g.status(g.enemy.id)).toBe('alive');
    await runTick(app.mortars, g.t0 + 13_000);
    expect(await g.status(g.enemy.id)).toBe('out');
    expect(await g.status(g.ally.id)).toBe('alive');

    // Tirs effacés dans BSM : la zone disparaît, l'allié peut y entrer.
    bsm[g.session]!.shots = {};
    await place(g.s.gameId, g.ally.id, 2.36, 48.86);
    for (const s of [15, 21, 27]) await runTick(app.mortars, g.t0 + s * 1000);
    await settle();
    expect(await g.status(g.ally.id)).toBe('alive');
    expect(g.ally.of('mortar:changed').length).toBeGreaterThan(0);
  });

  it('IEM : carte et chat brouillés dans la zone pour les deux camps, drone neutralisé, selon les réglages', async () => {
    app.perks.stop();
    try {
      const g = await linked();
      await place(g.s.gameId, g.ally.id, 2.3605, 48.86);
      await place(g.s.gameId, g.enemy.id, 2.36, 48.8605);
      await app.inject({ method: 'PUT', url: `${G(g.s)}/teams/${g.s.blueId}/perks/drone`, headers: orga, payload: { allowedLevels: [5], params: { arrivalSec: 0 } } });
      const drone = (await app.inject({ method: 'POST', url: `${G(g.s)}/perks/drone/activate`, headers: g.ally.headers, payload: { center: [2.36, 48.861] } })).json();
      await g.shoot({ fx: 'emp', radius: 100, dur: 300 });
      const t = Date.now();
      await runTick(app.perks, t);
      await settle();
      const until = new Date(g.t0 + 300_000).toISOString();
      const say = async (p: { headers: Headers }) =>
        (await app.inject({ method: 'POST', url: `${G(g.s)}/messages`, headers: p.headers, payload: { id: crypto.randomUUID(), channel: 'team', body: 'Contact' } })).statusCode;
      for (const p of [g.ally, g.enemy]) {
        expect(p.of('perk:mapJammed')).toEqual([{ until }]);
        expect(await say(p)).toBe(409);
      }
      expect(await g.status(g.enemy.id)).toBe('alive');
      expect(g.ally.of('perk:upserted').filter((a: { id: string }) => a.id === drone.id).at(-1).neutralizedAt).not.toBeNull();

      // Sorti de la zone : tout revient.
      await place(g.s.gameId, g.enemy.id, 2.37, 48.86);
      await runTick(app.perks, t + 1000);
      await settle();
      expect(g.enemy.of('perk:mapJammed').at(-1)).toEqual({ until: null });
      expect(await say(g.enemy)).toBe(200);

      // L'orga décoche tout : l'obus tombe sans rien couper.
      const off = await linked({ jamMap: false, disruptChat: false, jamPerks: false });
      await place(off.s.gameId, off.enemy.id, 2.36, 48.86);
      await off.shoot({ fx: 'emp' });
      await runTick(app.perks, Date.now());
      await settle();
      expect(off.enemy.of('perk:mapJammed')).toEqual([]);
      expect((await app.inject({ method: 'POST', url: `${G(off.s)}/messages`, headers: off.enemy.headers, payload: { id: crypto.randomUUID(), channel: 'team', body: 'Contact' } })).statusCode).toBe(200);
    } finally {
      app.perks.start();
    }
  });
});
