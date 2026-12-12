import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { games } from '../db/schema.js';
import { purgeExpiredGames } from '../games/purge.js';
import { createInvite, join, newOrga, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => {
  await app.close();
});

async function quick(nickname = 'Hôte') {
  const res = await app.inject({ method: 'POST', url: '/api/v1/quick-games', payload: { nickname } });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { profile: body.profile, host: { authorization: `Bearer ${body.token}` } as Headers };
}

describe('sortie rapide (D59)', () => {
  it('crée sans compte une partie en cours dont le créateur est commandant, effacée à échéance', async () => {
    const { profile } = await quick('Niamo');
    expect(profile.level).toBe(2);
    expect(profile.game.quick).toBe(true);
    expect(profile.game.status).toBe('running');
    expect(profile.game.name).toBe('Groupe de Niamo');
    expect(profile.team?.name).toBe('Groupe de Niamo');
    const hours = (Date.parse(profile.game.expiresAt) - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(71);
    expect(hours).toBeLessThanOrEqual(72);
  });

  it('le créateur invite ses amis par QR dans sa seule équipe', async () => {
    const { profile, host } = await quick();
    const inv = await createInvite(app, host, profile.game.id, { teamId: profile.team.id, level: 5 });
    expect(inv.statusCode).toBe(201);
    const friend = await join(app, inv.json().token, 'Ami');
    expect(friend.res.statusCode).toBe(200);
    expect(friend.res.json().profile.team.id).toBe(profile.team.id);
    // Pas plus haut que lui, pas d'orga.
    expect((await createInvite(app, host, profile.game.id, { teamId: profile.team.id, level: 2 })).statusCode).toBe(403);
    expect((await createInvite(app, host, profile.game.id, { level: 1 })).statusCode).toBe(403);
  });

  it('personne n\'est orga : ni équipe adverse, ni perks, ni zones', async () => {
    const { profile, host } = await quick();
    const g = `/api/v1/games/${profile.game.id}`;
    expect((await app.inject({ method: 'POST', url: `${g}/teams`, headers: host, payload: { name: 'Rouges', color: '#E02424' } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({ method: 'PUT', url: `${g}/teams/${profile.team.id}/perks/drone`, headers: host, payload: { uses: 3 } })).statusCode).toBeGreaterThanOrEqual(400);
    const square = { type: 'Polygon', coordinates: [[[2.35, 48.85], [2.351, 48.85], [2.351, 48.8506], [2.35, 48.8506], [2.35, 48.85]]] };
    expect((await app.inject({ method: 'POST', url: `${g}/zones`, headers: host, payload: { name: 'Z', shape: 'polygon', geometry: square } })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('seul le créateur termine la sortie ; tout est effacé ensuite', async () => {
    const { profile, host } = await quick();
    const inv = await createInvite(app, host, profile.game.id, { teamId: profile.team.id, level: 5 });
    const friend = (await join(app, inv.json().token, 'Ami')).headers!;
    expect((await app.inject({ method: 'POST', url: '/api/v1/me/quick-game/end', headers: friend })).statusCode).toBe(403);
    expect((await app.inject({ method: 'POST', url: '/api/v1/me/quick-game/end', headers: host })).statusCode).toBe(204);
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: friend })).json();
    expect(me.game.status).toBe('ended');
    // Échéance passée : la partie, ses membres et leurs sessions disparaissent.
    await purgeExpiredGames(app, new Date(Date.now() + 3600_000));
    expect(await app.db.select().from(games).where(eq(games.id, profile.game.id))).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: friend })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: host })).statusCode).toBe(401);
  });

  it('une partie normale jamais terminée n\'est pas effacée par la purge, même longtemps après', async () => {
    const headers = await newOrga(app);
    const game = (await app.inject({ method: 'POST', url: '/api/v1/games', headers, payload: { name: 'Normale' } })).json();
    await purgeExpiredGames(app, new Date(Date.now() + 365 * 24 * 3600_000));
    expect((await app.db.select().from(games).where(eq(games.id, game.id))).length).toBe(1);
  });
});
