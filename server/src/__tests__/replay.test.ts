import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';
import { apiKey, superadmin } from './helpers-admin.js';

let app: FastifyInstance;
let orga: Headers;

beforeAll(async () => {
  app = await testApp();
  orga = await newOrga(app);
});
afterAll(() => app.close());

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Une petite partie jouée : statut, déplacements, zone modifiée, marqueur posé puis effacé, statut joueur. */
async function playedGame() {
  const s = await openGameWithTeams(app, orga);
  await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/status`, headers: orga, payload: { status: 'running' } });
  const player = (await join(app, (await createInvite(app, orga, s.gameId, { teamId: s.blueId, level: 5 })).json().token, 'Falcon')).headers!;
  const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: player })).json();
  await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: player, payload: { lon: 2.25, lat: 47.28 } });
  const zone = (
    await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/zones`, headers: orga, payload: { name: 'Village', shape: 'circle', type: 'objective', geometry: { type: 'Point', coordinates: [2.25, 47.28] }, style: { radius: 80 } } })
  ).json();
  await app.inject({ method: 'PATCH', url: `/api/v1/games/${s.gameId}/zones/${zone.id}`, headers: orga, payload: { name: 'Village nord' } });
  const markerId = randomUUID();
  await app.inject({ method: 'POST', url: `/api/v1/games/${s.gameId}/objects`, headers: player, payload: { id: markerId, kind: 'marker', geometry: { type: 'Point', coordinates: [2.251, 47.281] }, style: { iconKey: 'infantry' }, label: 'Ennemi' } });
  await pause(1100);
  await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: player, payload: { lon: 2.2502, lat: 47.2801 } });
  await app.inject({ method: 'DELETE', url: `/api/v1/games/${s.gameId}/objects/${markerId}`, headers: player });
  await app.inject({ method: 'POST', url: '/api/v1/me/status', headers: player, payload: { status: 'hit' } });
  return { ...s, player, membershipId: me.membershipId as string, zoneId: zone.id as string, markerId };
}

describe('replay (§3.8)', () => {
  it('métadonnées : joueurs, journal avec le statut de partie, versions des zones et des objets', async () => {
    const g = await playedGame();
    const res = await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay`, headers: orga });
    expect(res.statusCode).toBe(200);
    const meta = res.json();
    expect(meta.members.map((m: { nickname: string }) => m.nickname)).toEqual(['Falcon']);
    expect(meta.events.filter((e: { type: string }) => e.type === 'game_status').at(-1)).toMatchObject({ isKeyEvent: true, payload: { status: 'running' } });
    expect(meta.zones.map((v: { zone: { name: string } | null }) => v.zone?.name)).toEqual(['Village', 'Village nord']);
    expect(meta.objects.map((v: { action: string }) => v.action)).toEqual(['create', 'delete']);
    expect(Date.parse(meta.to)).toBeGreaterThan(Date.parse(meta.from));
    expect(meta.teams).toHaveLength(2);
  });

  it('positions par tranche, avec le point d\'avant pour interpoler dès le début', async () => {
    const g = await playedGame();
    const meta = (await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay`, headers: orga })).json();
    const all = (await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay/positions?from=${meta.from}&to=${new Date(Date.parse(meta.to) + 1).toISOString()}`, headers: orga })).json();
    const track = all.tracks[g.membershipId];
    expect(track).toHaveLength(2);
    expect(track[0].slice(1, 3)).toEqual([2.25, 47.28]);
    // Tranche qui commence entre les deux points : le premier y est quand même, comme ancre.
    const mid = new Date(track[1][0] - 1).toISOString();
    const late = (await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay/positions?from=${mid}&to=${new Date(track[1][0] + 1).toISOString()}`, headers: orga })).json();
    expect(late.tracks[g.membershipId].map((p: number[]) => p[0])).toEqual([track[0][0], track[1][0]]);
    const tooLong = await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay/positions?from=2026-01-01T00:00:00Z&to=2026-01-02T00:00:00Z`, headers: orga });
    expect(tooLong.statusCode).toBe(400);
  });

  it('export complet, rouvrable', async () => {
    const g = await playedGame();
    const res = await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay/export`, headers: orga });
    expect(res.headers['content-disposition']).toContain('.replay.json');
    const file = res.json();
    expect(file).toMatchObject({ format: 'bse-replay', version: 1 });
    expect(file.tracks[g.membershipId]).toHaveLength(2);
    expect(file.meta.game.id).toBe(g.gameId);
  });

  it('découpe (D124) : une fois la partie finie, bornes, messages et export suivent ; rien n\'est perdu', async () => {
    const g = await playedGame();
    const url = `/api/v1/games/${g.gameId}/replay`;
    const meta = async (q = '') => (await app.inject({ method: 'GET', url: `${url}${q}`, headers: orga })).json();
    const cut = (trim: unknown, headers = orga) => app.inject({ method: 'PUT', url: `${url}/trim`, headers, payload: { trim } });
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/messages`, headers: g.player, payload: { id: randomUUID(), channel: 'team', body: 'Avant la fin' } });
    const all = await meta();
    const points = (await app.inject({ method: 'GET', url: `${url}/export`, headers: orga })).json().tracks[g.membershipId];
    // Du second point (après la pose de la zone) à la fin du même instant.
    const trim = { from: new Date(points[1][0]).toISOString(), to: new Date(points[1][0] + 1).toISOString() };
    expect((await cut(trim)).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/status`, headers: orga, payload: { status: 'ended' } });
    expect((await cut(trim, g.player)).statusCode).toBe(404);
    expect((await cut({ from: trim.to, to: trim.from })).statusCode).toBe(400);
    expect((await cut(trim)).statusCode).toBe(204);

    const kept = await meta();
    expect(kept).toMatchObject({ from: trim.from, to: trim.to, trim, messages: [] });
    // La zone créée avant le début reste sur la carte.
    expect(kept.zones).toHaveLength(2);
    const file = (await app.inject({ method: 'GET', url: `${url}/export`, headers: orga })).json();
    expect(file.meta).toMatchObject({ from: trim.from, to: trim.to });
    expect(file.tracks[g.membershipId].map((p: number[]) => p[0])).toEqual(points.map((p: number[]) => p[0]));

    const full = await meta('?full=1');
    expect(full).toMatchObject({ from: all.from, trim });
    expect(full.messages).toHaveLength(1);
    // Encore possible une fois archivée ; null rend tout.
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/status`, headers: orga, payload: { status: 'archived' } });
    expect((await cut(null)).statusCode).toBe(204);
    expect(await meta()).toMatchObject({ from: all.from, trim: null });
  });

  it('export d\'une partie de plusieurs jours (D124)', async () => {
    const g = await playedGame();
    await app.db.execute(sql`insert into position_history (game_id, membership_id, lon, lat, recorded_at) values (${g.gameId}, ${g.membershipId}, 2.25, 47.28, now() - interval '72 hours')`);
    const res = await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay/export`, headers: orga });
    expect(res.statusCode).toBe(200);
    expect(res.json().tracks[g.membershipId]).toHaveLength(3);
  });

  it('réservé aux orgas ; une clé API a besoin de « live:read »', async () => {
    const g = await playedGame();
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay`, headers: g.player })).statusCode).toBe(404);
    const admin = await superadmin(app);
    const email = (await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: orga })).json().email;
    const live = await apiKey(app, admin, { name: 'Replay', ownerEmail: email, scopes: ['live:read'] });
    const other = await apiKey(app, admin, { name: 'Autre', ownerEmail: email, scopes: ['games:read'] });
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay`, headers: live.headers })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${g.gameId}/replay`, headers: other.headers })).statusCode).toBe(403);
  });
});

describe('replay du joueur (D128)', () => {
  const get = (url: string, headers: Headers) => app.inject({ method: 'GET', url: `/api/v1${url}`, headers });
  const say = (gameId: string, headers: Headers, body: string, channel = 'team') => app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/messages`, headers, payload: { id: randomUUID(), channel, body } });
  const mark = (gameId: string, headers: Headers, label: string, shareScope: string) =>
    app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/objects`, headers, payload: { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [2.252, 47.282] }, style: { iconKey: 'infantry' }, label, shareScope } });

  it('partie finie : les deux équipes, les marqueurs des joueurs, ses messages ; rien de l\'orga ni de privé', async () => {
    const g = await playedGame();
    const red = (await join(app, (await createInvite(app, orga, g.gameId, { teamId: g.redId, level: 5 })).json().token, 'Viper')).headers!;
    const redId = (await get('/me', red)).json().membershipId as string;
    await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: red, payload: { lon: 2.26, lat: 47.29 } });
    await say(g.gameId, g.player, 'Bleus au nord');
    await say(g.gameId, red, 'Rouges au sud');
    await say(g.gameId, g.player, 'Question', 'orga');
    await say(g.gameId, orga, 'Annonce', 'orga');
    await mark(g.gameId, red, 'Embuscade', 'team');
    await mark(g.gameId, red, 'Perso', 'self');
    await mark(g.gameId, orga, 'Depart', 'all');
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/zones`, headers: orga, payload: { name: 'Secret', shape: 'circle', type: 'objective', visibility: { mode: 'orga', teamIds: [] }, geometry: { type: 'Point', coordinates: [2.25, 47.28] }, style: { radius: 80 } } });

    expect((await get('/me/replay', g.player)).statusCode).toBe(409);
    expect((await get('/me/replay/export', g.player)).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/status`, headers: orga, payload: { status: 'ended' } });
    expect((await get('/me/game', g.player)).json()).toMatchObject({ id: g.gameId, status: 'ended', purgeAt: expect.any(String) });

    const res = await get('/me/replay/export', g.player);
    const file = res.json();
    expect(Object.keys(file.tracks).sort()).toEqual([g.membershipId, redId].sort());
    expect(file.meta.members).toHaveLength(2);
    const labels = file.meta.objects.map((v: { object: { label: string } }) => v.object.label);
    expect(labels).toContain('Embuscade');
    expect(file.meta.messages.map((m: { body: string }) => m.body)).toEqual(['Bleus au nord']);
    for (const secret of ['Perso', 'Depart', 'Annonce', 'Question', 'Rouges au sud', 'Secret']) expect(res.body).not.toContain(secret);
    expect(file.meta.events.map((e: { type: string }) => e.type).filter((x: string) => x.startsWith('zone_'))).toEqual([]);
    // Par tranches : la même chose.
    const chunk = (await get(`/me/replay/positions?from=${file.meta.from}&to=${new Date(Date.parse(file.meta.to) + 1).toISOString()}`, g.player)).json();
    expect(chunk.tracks[redId]).toHaveLength(1);
  });

  it('parti de lui-même : plus rien pendant la partie, le replay une fois finie ; retiré par l\'orga : rien', async () => {
    const g = await playedGame();
    const out = (await join(app, (await createInvite(app, orga, g.gameId, { teamId: g.redId, level: 5 })).json().token, 'Viper')).headers!;
    const outId = (await get('/me', out)).json().membershipId as string;
    expect((await app.inject({ method: 'POST', url: '/api/v1/me/logout', headers: g.player })).statusCode).toBe(204);
    await app.inject({ method: 'DELETE', url: `/api/v1/games/${g.gameId}/members/${outId}`, headers: orga });
    expect((await get('/me', g.player)).statusCode).toBe(401);
    expect((await get(`/games/${g.gameId}/objects`, g.player)).statusCode).toBe(401);
    expect((await get('/me/game', g.player)).json().status).toBe('running');
    expect((await get('/me/replay', g.player)).statusCode).toBe(409);
    await app.inject({ method: 'POST', url: `/api/v1/games/${g.gameId}/status`, headers: orga, payload: { status: 'ended' } });
    expect((await get('/me/replay', g.player)).statusCode).toBe(200);
    expect((await get('/me/game', out)).statusCode).toBe(401);
    expect((await get('/me/replay', out)).statusCode).toBe(401);
  });
});
