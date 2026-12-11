import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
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
