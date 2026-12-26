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



const G = (s: { gameId: string }) => `/api/v1/games/${s.gameId}`;
const grant = (s: { gameId: string }, teamId: string, perkId: string, body: object) =>
  app.inject({ method: 'PUT', url: `${G(s)}/teams/${teamId}/perks/${perkId}`, headers: orga, payload: { allowedLevels: [5], cooldownSec: 0, ...body } });
const launch = (s: { gameId: string }, h: Headers, perkId: string, center: [number, number]) =>
  app.inject({ method: 'POST', url: `${G(s)}/perks/${perkId}/activate`, headers: h, payload: { center } });

describe('dotations et lancement (§3.5, §5)', () => {
  it('un joueur ne voit que les dotations de son équipe ; grade, quota et cooldown vérifiés par le serveur', async () => {
    const s = await scenario();
    expect((await grant(s, s.blueId, 'drone', { uses: 1 })).statusCode).toBe(204);
    expect((await grant(s, s.redId, 'jammer', { uses: null, allowedLevels: [2] })).statusCode).toBe(204);
    // Un joueur n'accorde rien.
    expect((await app.inject({ method: 'PUT', url: `${G(s)}/teams/${s.blueId}/perks/jammer`, headers: s.a, payload: {} })).statusCode).toBe(404);

    const mine = (await app.inject({ method: 'GET', url: `${G(s)}/perks`, headers: s.a })).json();
    expect(mine.grants.map((g: { perkId: string }) => g.perkId)).toEqual(['drone']);
    expect(mine.grants[0]).toMatchObject({ uses: 1, used: 0, params: { diameter: 150 } });

    expect((await launch(s, s.r, 'jammer', [2.35, 48.85])).json().error.code).toBe('PERK_LEVEL');
    expect((await launch(s, s.r, 'drone', [2.35, 48.85])).statusCode).toBe(404);
    expect((await launch(s, s.a, 'drone', [2.35, 48.85])).statusCode).toBe(201);
    expect((await launch(s, s.b, 'drone', [2.35, 48.85])).json().error.code).toBe('PERK_QUOTA');

    await grant(s, s.blueId, 'drone', { uses: null, cooldownSec: 600 });
    expect((await launch(s, s.a, 'drone', [2.35, 48.85])).json().error.code).toBe('PERK_COOLDOWN');
    const after = (await app.inject({ method: 'GET', url: `${G(s)}/perks`, headers: s.a })).json();
    expect(after.grants[0].used).toBe(1);
    expect(after.grants[0].readyAt).not.toBeNull();
  });

  it('pas de lancement hors partie en cours', async () => {
    const s = await scenario();
    await grant(s, s.blueId, 'drone', {});
    await app.inject({ method: 'POST', url: `${G(s)}/status`, headers: orga, payload: { status: 'paused' } });
    expect((await launch(s, s.a, 'drone', [2.35, 48.85])).json().error.code).toBe('GAME_NOT_RUNNING');
  });
});

describe('drone et brouilleur (§5.1, §5.2)', () => {
  it('le drone révèle les ennemis du cercle à sa seule équipe ; l\'ennemi ne voit ni l\'icône ni la révélation', async () => {
    const s = await scenario();
    await grant(s, s.blueId, 'drone', { params: { diameter: 200, arrivalSec: 0, refreshSec: 2, durationSec: 60 } });
    const cb = await client(s.b);
    const cr = await client(s.r);
    const co = await client(orga);
    await emit(co.socket, 'orga:watch', { gameId: s.gameId });
    expect((await emit(cr.socket, 'position', { lon: 2.3502, lat: 48.8501, accuracy: 5 })).ok).toBe(true);
    const drone = (await launch(s, s.a, 'drone', [2.35, 48.85])).json();
    await settle(2600);

    expect(cb.of('perk:upserted')).toEqual([expect.objectContaining({ id: drone.id, launchedBy: 'Bleu-A' })]);
    const reveal = cb.of('perk:reveal').at(-1);
    expect(reveal.activationId).toBe(drone.id);
    expect(reveal.members).toEqual([expect.objectContaining({ membershipId: s.rId, teamId: s.redId, lon: 2.3502 })]);
    // L'ennemi : rien sur ce drone (icône réservée au lanceur), aucune révélation.
    expect(JSON.stringify(cr.received)).not.toContain(drone.id);
    expect(cr.of('perk:reveal')).toEqual([]);
    expect(co.of('perk:upserted')).toHaveLength(1);
  }, 15_000);

  it('un brouilleur adverse neutralise le drone ; le lanceur est prévenu', async () => {
    const s = await scenario();
    await grant(s, s.blueId, 'drone', { params: { diameter: 200, arrivalSec: 0, refreshSec: 2, durationSec: 60 } });
    await grant(s, s.redId, 'jammer', { params: { radius: 100 } });
    const ca = await client(s.a);
    await emit((await client(s.r)).socket, 'position', { lon: 2.3502, lat: 48.8501, accuracy: 5 });
    const drone = (await launch(s, s.a, 'drone', [2.35, 48.85])).json();
    expect((await launch(s, s.r, 'jammer', [2.351, 48.85])).statusCode).toBe(201);
    await settle(1600);
    expect(ca.of('perk:jammed')).toEqual([{ activationId: drone.id }]);
    const last = ca.of('perk:upserted').filter((a: { id: string }) => a.id === drone.id).at(-1);
    expect(last.neutralizedAt).not.toBeNull();
    // Plus aucune révélation après la neutralisation.
    const n = ca.of('perk:reveal').length;
    await settle(2200);
    expect(ca.of('perk:reveal').slice(n).every((r: { members: unknown[] }) => r.members.length === 0)).toBe(true);
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.map((e: { type: string }) => e.type)).toEqual(expect.arrayContaining(['perk_activated', 'perk_neutralized']));
  }, 15_000);

  it('option « perturber le chat » : un adversaire dans la zone ne peut plus émettre', async () => {
    const s = await scenario();
    await grant(s, s.redId, 'jammer', { params: { radius: 100, disruptChat: true } });
    const ca = await client(s.a);
    await emit(ca.socket, 'position', { lon: 2.3501, lat: 48.85, accuracy: 5 });
    await launch(s, s.r, 'jammer', [2.35, 48.85]);
    const send = (h: Headers, channel = 'team', body = 'Contact') => app.inject({ method: 'POST', url: `${G(s)}/messages`, headers: h, payload: { id: crypto.randomUUID(), channel, body } });
    expect((await send(s.a)).json().error.code).toBe('JAMMED');
    // Une alerte à l'orga passe toujours (D163) ; un message ordinaire à l'orga, ou le même texte à l'équipe, non.
    expect((await send(s.a, 'orga', '[ALERTE] Blessé réel')).statusCode).toBe(200);
    expect((await send(s.a, 'orga')).json().error.code).toBe('JAMMED');
    expect((await send(s.a, 'team', '[ALERTE] Contact')).json().error.code).toBe('JAMMED');
    expect((await send(s.b)).statusCode).toBe(200); // hors zone (aucune position)
    expect((await send(s.r)).statusCode).toBe(200); // l'équipe du brouilleur parle librement
  });
});

describe('satellite et carte brouillée (D61)', () => {
  it('le satellite révèle les ennemis partout, et aucun brouilleur ne l\'arrête', async () => {
    const s = await scenario();
    await grant(s, s.blueId, 'satellite', { params: { arrivalSec: 0, refreshSec: 2, durationSec: 60 } });
    await grant(s, s.redId, 'jammer', { params: { radius: 2000 } });
    const cb = await client(s.b);
    const cr = await client(s.r);
    // Ennemi à des kilomètres du point visé.
    await emit(cr.socket, 'position', { lon: 2.45, lat: 48.9, accuracy: 5 });
    expect((await launch(s, s.r, 'jammer', [2.35, 48.85])).statusCode).toBe(201);
    const sat = (await launch(s, s.a, 'satellite', [2.35, 48.85])).json();
    expect(sat.radius).toBe(0);
    await settle(1600);
    const reveal = cb.of('perk:reveal').filter((r: { activationId: string }) => r.activationId === sat.id).at(-1);
    expect(reveal.members).toEqual([expect.objectContaining({ membershipId: s.rId })]);
    const last = cb.of('perk:upserted').filter((a: { id: string }) => a.id === sat.id).at(-1);
    expect(last.neutralizedAt).toBeNull();
    expect(cr.of('perk:reveal')).toEqual([]);
  }, 15_000);

  it('brouilleur réglé pour : la carte des adversaires de la zone est brouillée, puis rendue', async () => {
    const s = await scenario();
    await grant(s, s.redId, 'jammer', { params: { radius: 100, jamMap: true } });
    const ca = await client(s.a);
    const cb = await client(s.b);
    // Au bord de la zone (~88 m du centre) : un pas suffit pour en sortir sans saut GPS.
    await emit(ca.socket, 'position', { lon: 2.3512, lat: 48.85, accuracy: 5 });
    await emit(cb.socket, 'position', { lon: 2.4, lat: 48.9, accuracy: 5 });
    const cr = await client(s.r);
    await emit(cr.socket, 'position', { lon: 2.3501, lat: 48.8501, accuracy: 5 });
    const jam = (await launch(s, s.r, 'jammer', [2.35, 48.85])).json();
    await settle(1600);
    expect(ca.of('perk:mapJammed')).toEqual([{ until: jam.endsAt }]);
    // Hors zone, et le brouilleur ne gêne pas sa propre équipe.
    expect(cb.of('perk:mapJammed')).toEqual([]);
    expect(cr.of('perk:mapJammed')).toEqual([]);
    expect((await app.inject({ method: 'GET', url: `${G(s)}/perks`, headers: s.a })).json().mapJammedUntil).toBe(jam.endsAt);

    // Sorti de la zone : la carte revient.
    expect((await emit(ca.socket, 'position', { lon: 2.3516, lat: 48.85, accuracy: 5 })).ok).toBe(true);
    await settle(1600);
    expect(ca.of('perk:mapJammed').at(-1)).toEqual({ until: null });
    expect((await app.inject({ method: 'GET', url: `${G(s)}/perks`, headers: s.a })).json().mapJammedUntil).toBeNull();
  }, 15_000);
});

describe('interception radio (D84)', () => {
  it('les messages rapides adverses envoyés dans la zone vont à la seule équipe lanceuse ; un brouilleur l\'éteint', async () => {
    const s = await scenario();
    await app.inject({ method: 'PATCH', url: G(s), headers: orga, payload: { quickMessages: ['Contact !', 'En position'] } });
    await grant(s, s.blueId, 'radioIntercept', { params: { radius: 200, durationSec: 120 } });
    await grant(s, s.redId, 'jammer', { params: { radius: 100 } });
    const ca = await client(s.a);
    const cr = await client(s.r);
    await emit(cr.socket, 'position', { lon: 2.3502, lat: 48.8501, accuracy: 5 });
    const act = (await launch(s, s.a, 'radioIntercept', [2.35, 48.85])).json();
    expect(act.radius).toBe(200);
    const send = (h: Headers, body: string) => app.inject({ method: 'POST', url: `${G(s)}/messages`, headers: h, payload: { id: crypto.randomUUID(), channel: 'team', body } });
    await send(s.r, 'Contact !');
    await send(s.r, 'Ennemi au nord de la ferme'); // texte libre : jamais intercepté
    await send(s.a, 'En position'); // sa propre équipe : rien à intercepter
    await settle();
    expect(ca.of('perk:intercept')).toEqual([{ activationId: act.id, body: 'Contact !', at: expect.any(String) }]);
    expect(cr.of('perk:intercept')).toEqual([]);
    const journal = (await app.inject({ method: 'GET', url: `${G(s)}/journal`, headers: orga })).json();
    expect(journal.find((e: { type: string }) => e.type === 'perk_intercept')?.payload).toMatchObject({ body: 'Contact !', teamId: s.blueId });
    // Un autre rouge hors du cercle : rien.
    const far = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.redId, level: 5 })).json().token, 'Rouge-loin')).headers!;
    await emit((await client(far)).socket, 'position', { lon: 2.36, lat: 48.85, accuracy: 5 });
    await send(far, 'Contact !');
    await settle();
    expect(ca.of('perk:intercept')).toHaveLength(1);
    // Brouilleur rouge sur la zone : l'interception tombe.
    await launch(s, s.r, 'jammer', [2.351, 48.85]);
    await settle(1600);
    expect(ca.of('perk:upserted').filter((a: { id: string }) => a.id === act.id).at(-1).neutralizedAt).not.toBeNull();
    await send(s.r, 'Contact !');
    await settle();
    expect(ca.of('perk:intercept')).toHaveLength(1);
  }, 15_000);
});
