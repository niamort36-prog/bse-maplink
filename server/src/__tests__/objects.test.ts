import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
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

const marker = (over: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  kind: 'marker',
  geometry: { type: 'Point', coordinates: [2.4, 47.08] },
  style: { iconKey: 'infantry', affiliation: 'hostile' },
  label: 'Ennemi',
  ...over,
});

const post = (gameId: string, h: Headers, body: object) => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/objects`, headers: h, payload: body });
const list = async (gameId: string, h: Headers) =>
  ((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}/objects`, headers: h })).json() as Array<{ id: string }>).map((o) => o.id);

describe('marqueur « ennemi » (§13 : critère du MVP)', () => {
  it('les alliés le reçoivent en direct avec l\'heure serveur, l\'équipe adverse jamais', async () => {
    const s = await scenario();
    const cb = await client(s.b.headers);
    const cr = await client(s.r.headers);
    const co = await client(orga);
    await new Promise((resolve) => co.socket.emit('orga:watch', { gameId: s.gameId }, resolve));

    const sentAt = Date.now();
    const m = marker();
    const res = await post(s.gameId, s.a.headers, m);
    expect(res.statusCode).toBe(200);
    expect(Date.parse(res.json().createdAt)).toBeGreaterThanOrEqual(sentAt - 1000);
    await settle();

    expect(cb.of('object:upserted').map((o) => o.id)).toEqual([m.id]);
    expect(co.of('object:upserted').map((o) => o.id)).toEqual([m.id]);
    expect(cr.of('object:upserted')).toEqual([]);
    expect(JSON.stringify(cr.received)).not.toContain(m.id);
    expect(await list(s.gameId, s.r.headers)).toEqual([]);
  });

  it('le renvoi du même objet (file hors ligne) ne crée pas de doublon', async () => {
    const s = await scenario();
    const m = marker();
    expect((await post(s.gameId, s.a.headers, m)).statusCode).toBe(200);
    expect((await post(s.gameId, s.a.headers, m)).statusCode).toBe(200);
    expect(await list(s.gameId, s.b.headers)).toEqual([m.id]);
    // Un autre joueur ne peut pas réutiliser l'identifiant.
    expect((await post(s.gameId, s.b.headers, m)).statusCode).toBe(409);
  });
});

describe('portées de partage (§4.5)', () => {
  it('escouade : le groupe, la section au-dessus voit seulement si posé au niveau section', async () => {
    const s = await scenario();
    const m = marker({ shareScope: 'unit' });
    await post(s.gameId, s.a.headers, m);
    expect(await list(s.gameId, s.sl.headers)).toEqual([m.id]);
    expect(await list(s.gameId, s.b.headers)).toEqual([]);
    expect(await list(s.gameId, s.cdt.headers)).toEqual([]);
    expect(await list(s.gameId, orga)).toEqual([m.id]);
  });

  it('un marqueur d\'escouade est diffusé à la room de l\'escouade seulement', async () => {
    const s = await scenario();
    const csl = await client(s.sl.headers);
    const cb = await client(s.b.headers);
    const m = marker({ shareScope: 'unit' });
    await post(s.gameId, s.a.headers, m);
    await settle();
    expect(csl.of('object:upserted').map((o) => o.id)).toEqual([m.id]);
    expect(cb.of('object:upserted')).toEqual([]);
  });

  it('moi seul et destinataire', async () => {
    const s = await scenario();
    const mine = marker({ shareScope: 'self' });
    const forB = marker({ shareScope: 'player', recipientMembershipId: s.b.id });
    await post(s.gameId, s.a.headers, mine);
    await post(s.gameId, s.a.headers, forB);
    expect((await list(s.gameId, s.a.headers)).sort()).toEqual([mine.id, forB.id].sort());
    expect(await list(s.gameId, s.b.headers)).toEqual([forB.id]);
    expect(await list(s.gameId, s.sl.headers)).toEqual([]);
  });

  it('impossible d\'envoyer un marqueur à un ennemi', async () => {
    const s = await scenario();
    const res = await post(s.gameId, s.a.headers, marker({ shareScope: 'player', recipientMembershipId: s.r.id }));
    expect(res.statusCode).toBe(400);
  });

  it('restreindre le partage retire l\'objet chez ceux qui ne le voient plus', async () => {
    const s = await scenario();
    const m = marker();
    await post(s.gameId, s.a.headers, m);
    const cb = await client(s.b.headers);
    const csl = await client(s.sl.headers);
    await app.inject({ method: 'PATCH', url: `/api/v1/games/${s.gameId}/objects/${m.id}`, headers: s.a.headers, payload: { shareScope: 'unit' } });
    await settle();
    expect(cb.of('object:removed')).toEqual([{ id: m.id }]);
    expect(cb.of('object:upserted')).toEqual([]);
    expect(csl.of('object:upserted').map((o) => o.id)).toEqual([m.id]);
    expect(csl.of('object:removed')).toEqual([]);
  });
});

describe('droits d\'édition (§4.5)', () => {
  const patch = (s: { gameId: string }, h: Headers, id: string, body: object) =>
    app.inject({ method: 'PATCH', url: `/api/v1/games/${s.gameId}/objects/${id}`, headers: h, payload: body });

  it('l\'auteur modifie ; l\'heure affichée devient celle de la modification', async () => {
    const s = await scenario();
    const m = marker();
    const created = (await post(s.gameId, s.a.headers, m)).json();
    await settle(20);
    const res = await patch(s, s.a.headers, m.id, { comment: 'Deux tireurs', geometry: { type: 'Point', coordinates: [2.41, 47.09] } });
    expect(res.json()).toMatchObject({ comment: 'Deux tireurs', geometry: { coordinates: [2.41, 47.09] } });
    expect(res.json().updatedAt > created.updatedAt).toBe(true);
    expect(res.json().createdAt).toBe(created.createdAt);
  });

  it('un égal ne peut pas ; son chef de groupe, son capitaine et son commandant oui', async () => {
    const s = await scenario();
    const m = marker();
    await post(s.gameId, s.a.headers, m);
    expect((await patch(s, s.b.headers, m.id, { label: 'x' })).statusCode).toBe(403);
    expect((await patch(s, s.sl.headers, m.id, { label: 'SL' })).statusCode).toBe(200);
    expect((await patch(s, s.cpt.headers, m.id, { label: 'CPT' })).statusCode).toBe(200);
    expect((await patch(s, s.cdt.headers, m.id, { label: 'CDT' })).statusCode).toBe(200);
  });

  it('l\'ennemi ne voit même pas que l\'objet existe (404)', async () => {
    const s = await scenario();
    const m = marker();
    await post(s.gameId, s.a.headers, m);
    expect((await patch(s, s.r.headers, m.id, { label: 'x' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/objects/${m.id}`, headers: s.r.headers })).statusCode).toBe(404);
  });

  it('la suppression est diffusée et l\'historique garde chaque version', async () => {
    const s = await scenario();
    const m = marker();
    await post(s.gameId, s.a.headers, m);
    await patch(s, s.a.headers, m.id, { label: 'Ennemi x2' });
    const cb = await client(s.b.headers);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/objects/${m.id}`, headers: orga })).statusCode).toBe(204);
    await settle();
    expect(cb.of('object:removed')).toEqual([{ id: m.id }]);
    expect(await list(s.gameId, s.b.headers)).toEqual([]);
    const history = await app.db.execute<{ action: string }>(
      (await import('drizzle-orm')).sql`select action from map_object_history where object_id = ${m.id} order by at`,
    );
    expect(history.map((h) => h.action)).toEqual(['create', 'update', 'delete']);
  });

  it('une partie terminée est en lecture seule', async () => {
    const s = await scenario();
    for (const status of ['running', 'ended']) {
      await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status } });
    }
    expect((await post(s.gameId, s.a.headers, marker())).statusCode).toBe(409);
  });
});

describe('validation', () => {
  it('refuse une géométrie qui ne correspond pas au type', async () => {
    const s = await scenario();
    const res = await post(s.gameId, s.a.headers, marker({ kind: 'line' }));
    expect(res.statusCode).toBe(400);
  });
  it('accepte une flèche, un polygone et un cercle', async () => {
    const s = await scenario();
    const ring = [[2, 47], [2.01, 47], [2.01, 47.01], [2, 47]];
    for (const body of [
      marker({ kind: 'arrow', geometry: { type: 'LineString', coordinates: [[2, 47], [2.01, 47.01]] } }),
      marker({ kind: 'polygon', geometry: { type: 'Polygon', coordinates: [ring] }, style: { fill: true, color: '#ff0000' } }),
      marker({ kind: 'circle', style: { radius: 80 } }),
    ]) {
      expect((await post(s.gameId, s.a.headers, body)).statusCode).toBe(200);
    }
  });
});

describe('préparation de la carte par l\'orga', () => {
  it('toutes les équipes, une équipe ou les orgas seulement, en direct et en liste', async () => {
    const s = await scenario();
    const cb = await client(s.b.headers);
    const cr = await client(s.r.headers);
    const all = marker({ shareScope: 'all', label: 'Point de rendez-vous' });
    const blue = marker({ shareScope: 'team', teamId: s.blueId, label: 'Objectif bleu' });
    const mine = marker({ shareScope: 'self', label: 'Note orga' });
    for (const m of [all, blue, mine]) {
      const res = await post(s.gameId, orga, m);
      expect(res.statusCode).toBe(200);
      expect(res.json().ownerMembershipId).toBeNull();
    }
    await settle();

    expect((await list(s.gameId, orga)).sort()).toEqual([all.id, blue.id, mine.id].sort());
    expect((await list(s.gameId, s.b.headers)).sort()).toEqual([all.id, blue.id].sort());
    expect(await list(s.gameId, s.r.headers)).toEqual([all.id]);
    expect(cb.of('object:upserted').map((o) => o.id).sort()).toEqual([all.id, blue.id].sort());
    expect(cr.of('object:upserted').map((o) => o.id)).toEqual([all.id]);
    expect(JSON.stringify(cr.received)).not.toContain(blue.id);
    expect(JSON.stringify(cb.received)).not.toContain(mine.id);
  });

  it('un joueur ne partage pas à tous et ne modifie pas un objet de l\'orga', async () => {
    const s = await scenario();
    expect((await post(s.gameId, s.cdt.headers, marker({ shareScope: 'all' }))).statusCode).toBe(400);
    const m = marker({ shareScope: 'all' });
    await post(s.gameId, orga, m);
    const patch = (h: Headers, body: Record<string, unknown>) =>
      app.inject({ method: 'PATCH', url: `/api/v1/games/${s.gameId}/objects/${m.id}`, headers: h, payload: body });
    expect((await patch(s.cdt.headers, { label: 'Pirate' })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/objects/${m.id}`, headers: s.cdt.headers })).statusCode).toBe(403);

    // L'orga le réserve aux Rouges : les Bleus le perdent en direct.
    const cb = await client(s.b.headers);
    expect((await patch(orga, { shareScope: 'team', teamId: s.redId })).statusCode).toBe(200);
    await settle();
    expect(cb.of('object:removed').map((o) => o.id)).toEqual([m.id]);
    expect(await list(s.gameId, s.b.headers)).toEqual([]);
    expect(await list(s.gameId, s.r.headers)).toEqual([m.id]);
  });

  it('se prépare dès le brouillon ; l\'équipe visée doit exister dans la partie', async () => {
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Préparation' } })).json();
    expect(game.status).toBe('draft');
    expect((await post(game.id, orga, marker({ shareScope: 'all' }))).statusCode).toBe(200);
    expect((await post(game.id, orga, marker({ shareScope: 'team' }))).statusCode).toBe(400);
    expect((await post(game.id, orga, marker({ shareScope: 'team', teamId: randomUUID() }))).statusCode).toBe(400);
    expect((await post(game.id, orga, marker({ shareScope: 'unit' }))).statusCode).toBe(400);
  });

  it("l'heure sur la carte : masquée si demandé, affichée par défaut et pour un objet d'avant ce champ (D70)", async () => {
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Sans heure' } })).json();
    const hidden = marker({ shareScope: 'all' });
    (hidden as { style: Record<string, unknown> }).style = { ...(hidden as { style: object }).style, showTime: false };
    expect((await post(game.id, orga, hidden)).json().style.showTime).toBe(false);
    const shown = await post(game.id, orga, marker({ shareScope: 'all' }));
    expect(shown.json().style.showTime).toBe(true);
    await app.db.execute(sql`update map_objects set style = style - 'showTime' where id = ${shown.json().id}`);
    const list = (await app.inject({ method: 'GET', url: `/api/v1/games/${game.id}/objects`, headers: orga })).json();
    expect(list.find((o: { id: string }) => o.id === shown.json().id).style.showTime).toBe(true);
  });
});

describe('motifs de trait et de remplissage', () => {
  it('enregistre barbelés et hachures ; un objet d\'avant ces champs reste lisible', async () => {
    const s = await scenario();
    const line = { id: randomUUID(), kind: 'line', geometry: { type: 'LineString', coordinates: [[2.4, 47.08], [2.41, 47.08]] }, style: { pattern: 'barbed' } };
    const area = { id: randomUUID(), kind: 'polygon', geometry: { type: 'Polygon', coordinates: [[[2.4, 47.08], [2.41, 47.08], [2.41, 47.09], [2.4, 47.08]]] }, style: { fill: true, fillPattern: 'hatch' } };
    expect((await post(s.gameId, s.a.headers, line)).json().style.pattern).toBe('barbed');
    expect((await post(s.gameId, s.a.headers, area)).json().style.fillPattern).toBe('hatch');
    // Objet enregistré par une version précédente : les nouveaux champs manquent.
    await app.db.execute(sql`update map_objects set style = style - 'pattern' - 'fillPattern' where id = ${line.id}`);
    const res = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/objects`, headers: s.a.headers });
    expect(res.statusCode).toBe(200);
    const old = res.json().find((o: { id: string }) => o.id === line.id);
    expect(old.style).toMatchObject({ pattern: 'none', fillPattern: 'solid' });
  });
});

describe('photos sur la carte (D64)', () => {
  // Plus petits JPEG valides : seuls les octets de tête comptent pour le contrôle du type.
  const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n, 1)]).toString('base64');

  it('envoi, pose, vignette visible de l\'équipe et cachée à l\'ennemi', async () => {
    const s = await scenario();
    const photoId = randomUUID();
    const up = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/photos`, headers: s.a.headers, payload: { id: photoId, full: jpeg(2000), thumb: jpeg(100) } });
    expect(up.statusCode).toBe(200);
    // Renvoi depuis la file : sans effet.
    expect((await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/photos`, headers: s.a.headers, payload: { id: photoId, full: jpeg(2000), thumb: jpeg(100) } })).statusCode).toBe(200);
    // Avant la pose : l'auteur seul la voit.
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/photos/${photoId}`, headers: s.b.headers })).statusCode).toBe(404);
    const created = await app.inject({
      method: 'POST',
      url: `/api/v1/games/${s.gameId}/objects`,
      headers: s.a.headers,
      payload: { id: randomUUID(), kind: 'photo', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, style: { photoId, color: '#FF4D4D' }, label: 'Bunker', shareScope: 'team' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().style.photoId).toBe(photoId);
    const thumb = await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/photos/${photoId}?size=thumb`, headers: s.b.headers });
    expect(thumb.statusCode).toBe(200);
    expect(thumb.headers['content-type']).toContain('image/jpeg');
    expect(thumb.rawPayload.length).toBe(104);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/photos/${photoId}`, headers: s.b.headers })).rawPayload.length).toBe(2004);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/photos/${photoId}`, headers: s.r.headers })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${s.gameId}/photos/${photoId}`, headers: orga })).statusCode).toBe(200);
  });

  it('refuse ce qui n\'est pas une image, et une photo sans image', async () => {
    const s = await scenario();
    const bad = await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/photos`, headers: s.a.headers, payload: { id: randomUUID(), full: Buffer.from('<html>').toString('base64'), thumb: jpeg(10) } });
    expect(bad.statusCode).toBe(400);
    const noImage = await app.inject({
      method: 'POST',
      url: `/api/v1/games/${s.gameId}/objects`,
      headers: s.a.headers,
      payload: { id: randomUUID(), kind: 'photo', geometry: { type: 'Point', coordinates: [2.35, 48.85] }, style: {}, shareScope: 'team' },
    });
    expect(noImage.statusCode).toBe(400);
  });
});
