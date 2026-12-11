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


const api = (method: string, url: string, headers: Headers, payload?: object) => app.inject({ method: method as 'GET', url: `/api/v1${url}`, headers, payload });
const level = async (gameId: string, h: Headers) => (await app.inject({ method: 'GET', url: '/api/v1/me', headers: h })).json().level as number;

describe('ORBAT par la hiérarchie (§4.9)', () => {
  it('critère du MVP : le commandant crée 2 escouades, nomme les SL, met une fréquence', async () => {
    const s = await scenario();
    const ca = await client(s.a.headers);
    const cr = await client(s.r.headers);
    const res = await api('POST', `/games/${s.gameId}/units`, s.cdt.headers, { teamId: s.blueId, name: 'Charlie', kind: 'squad', parentId: null });
    expect(res.statusCode).toBe(201);
    const C = res.json().id;
    await settle();
    // Toute l'équipe reçoit l'ORBAT à jour, jamais l'adversaire.
    expect(ca.of('units:changed').at(-1).units.map((u: { name: string }) => u.name)).toContain('Charlie');
    expect(cr.of('units:changed')).toEqual([]);

    expect((await api('PUT', `/games/${s.gameId}/members/${s.b.id}/unit`, s.cdt.headers, { unitId: C })).statusCode).toBe(204);
    const patched = await api('PATCH', `/games/${s.gameId}/units/${C}`, s.cdt.headers, { leaderMembershipId: s.b.id, radioFrequency: '446.075', symbol: 'recon', color: '#33AAFF' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ leaderMembershipId: s.b.id, radioFrequency: '446.075', symbol: 'recon', color: '#33AAFF' });
    // Nommé chef de groupe : il en prend le grade.
    expect(await level(s.gameId, s.b.headers)).toBe(4);
  });

  it('le capitaine réorganise sa section, pas au-delà', async () => {
    const s = await scenario();
    expect((await api('PUT', `/games/${s.gameId}/members/${s.a.id}/unit`, s.cpt.headers, { unitId: s.G2 })).statusCode).toBe(204);
    expect((await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.cpt.headers, { radioFrequency: '446.006' })).statusCode).toBe(200);
    expect((await api('POST', `/games/${s.gameId}/units`, s.cpt.headers, { teamId: s.blueId, name: 'Delta', parentId: s.S })).statusCode).toBe(201);
    expect((await api('POST', `/games/${s.gameId}/units`, s.cpt.headers, { teamId: s.blueId, name: 'Echo', parentId: null })).statusCode).toBe(403);
    // Sa propre section : ni déplacée, ni supprimée.
    expect((await api('DELETE', `/games/${s.gameId}/units/${s.S}`, s.cpt.headers)).statusCode).toBe(403);
    // Son commandant : intouchable.
    expect((await api('PUT', `/games/${s.gameId}/members/${s.cdt.id}/unit`, s.cpt.headers, { unitId: s.G1 })).statusCode).toBe(403);
  });

  it('le chef de groupe règle son groupe mais ne prend ni ne donne de joueurs', async () => {
    const s = await scenario();
    expect((await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.sl.headers, { name: 'Alpha Bis', radioFrequency: '446.1' })).statusCode).toBe(200);
    expect((await api('PATCH', `/games/${s.gameId}/units/${s.G2}`, s.sl.headers, { name: 'Volé' })).statusCode).toBe(403);
    expect((await api('PUT', `/games/${s.gameId}/members/${s.a.id}/unit`, s.sl.headers, { unitId: s.G2 })).statusCode).toBe(403);
    // Nommer un chef de groupe demande d'être au-dessus de ce grade.
    expect((await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.sl.headers, { leaderMembershipId: s.a.id })).statusCode).toBe(403);
  });

  it('un joueur ne touche pas à l\'ORBAT ; l\'adversaire ne voit pas qu\'un joueur existe', async () => {
    const s = await scenario();
    expect((await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.a.headers, { name: 'X' })).statusCode).toBe(403);
    expect((await api('PUT', `/games/${s.gameId}/members/${s.a.id}/unit`, s.r.headers, { unitId: null })).statusCode).toBe(404);
    expect((await api('GET', `/games/${s.gameId}/units`, s.r.headers)).json()).toEqual([]);
  });

  it('pas de boucle dans l\'arbre', async () => {
    const s = await scenario();
    const res = await api('PATCH', `/games/${s.gameId}/units/${s.S}`, orga, { parentId: s.G1 });
    expect(res.statusCode).toBe(400);
  });

  it('remplacer un chef : l\'ancien redevient joueur, le nouveau monte en grade', async () => {
    const s = await scenario();
    await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.cpt.headers, { leaderMembershipId: s.sl.id });
    await api('PATCH', `/games/${s.gameId}/units/${s.G1}`, s.cpt.headers, { leaderMembershipId: s.a.id });
    expect(await level(s.gameId, s.a.headers)).toBe(4);
    expect(await level(s.gameId, s.sl.headers)).toBe(5);
  });

  it('un changement d\'unité reconnecte le joueur dans les bonnes rooms', async () => {
    const s = await scenario();
    const ca = await client(s.a.headers);
    await api('PUT', `/games/${s.gameId}/members/${s.a.id}/unit`, s.cpt.headers, { unitId: s.G2 });
    await settle();
    expect(ca.socket.connected).toBe(false);
    ca.socket.connect();
    await settle(400);
    const cb = await client(s.b.headers);
    // Un message d'escouade de G2 lui parvient désormais.
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/messages`, headers: s.b.headers, payload: { id: randomUUID(), channel: 'unit', body: 'Bienvenue' } });
    await settle();
    expect(ca.of('message:new').map((m) => m.body)).toEqual(['Bienvenue']);
    void cb;
  });

  it('supprimer une unité : ses groupes remontent, ses joueurs restent sans unité', async () => {
    const s = await scenario();
    expect((await api('DELETE', `/games/${s.gameId}/units/${s.S}`, s.cdt.headers)).statusCode).toBe(204);
    const units = (await api('GET', `/games/${s.gameId}/units`, s.cdt.headers)).json();
    expect(units.find((u: { id: string }) => u.id === s.G1).parentId).toBeNull();
    expect((await api('GET', '/me', s.cpt.headers)).json().unit).toBeNull();
  });
});
