import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { games, players } from '../db/schema.js';
import { deleteGames, purgeExpiredGames } from '../games/purge.js';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => {
  await app.close();
});

const call = (method: 'GET' | 'POST' | 'DELETE', url: string, headers: Headers, payload?: object) => app.inject({ method, url: `/api/v1${url}`, headers, payload });
const bearer = (token: string): Headers => ({ authorization: `Bearer ${token}` });

async function setup() {
  const orga = await newOrga(app);
  const g = await openGameWithTeams(app, orga);
  const enter = async (teamId: string, name: string) => {
    const inv = await createInvite(app, orga, g.gameId, { teamId, level: 5 });
    const { res, headers } = await join(app, inv.json().token, name);
    return { id: res.json().profile.membershipId as string, playerId: res.json().profile.playerId as string, h: headers! };
  };
  const [host, ally, other, enemy] = [await enter(g.blueId, 'Hawk'), await enter(g.blueId, 'Viper'), await enter(g.blueId, 'Wolf'), await enter(g.redId, 'Rouge')];
  const status = (s: string) => call('POST', `/games/${g.gameId}/status`, orga, { status: s });
  const open = async (membershipIds: string[]) => {
    const res = await call('POST', '/me/sandboxes', host.h, { name: 'Assaut', membershipIds });
    expect(res.statusCode).toBe(201);
    return { id: res.json().profile.game.id as string, profile: res.json().profile, h: bearer(res.json().token) };
  };
  return { ...g, orga, host, ally, other, enemy, status, open };
}

describe('sandbox d\'une partie (D126)', () => {
  it('s\'ouvre pendant les inscriptions, pour les invités de son équipe seulement', async () => {
    const s = await setup();
    const box = await s.open([s.ally.id, s.enemy.id]);
    expect(box.profile.game).toMatchObject({ sandbox: true, parentId: s.gameId, name: 'Assaut', expiresAt: null });
    expect(box.profile.nickname).toBe('Hawk');
    expect((await call('GET', '/me/sandboxes', s.ally.h)).json()).toEqual([{ id: box.id, name: 'Assaut', hostName: 'Hawk', mine: false, membershipIds: expect.arrayContaining([s.host.id, s.ally.id]) }]);
    for (const p of [s.enemy, s.other]) {
      expect((await call('GET', '/me/sandboxes', p.h)).json()).toEqual([]);
      expect((await call('POST', `/me/sandboxes/${box.id}/open`, p.h)).statusCode).toBe(404);
    }
    const guest = bearer((await call('POST', `/me/sandboxes/${box.id}/open`, s.ally.h)).json().token);
    const marker = { id: randomUUID(), kind: 'marker', geometry: { type: 'Point', coordinates: [1.23, 43.63] }, style: { iconKey: 'infantry' }, label: 'Plan' };
    expect((await call('POST', `/games/${box.id}/objects`, guest, marker)).statusCode).toBe(200);
    // Le plan reste hors de la partie, et la session du sandbox n'ouvre pas la partie.
    expect((await call('GET', `/games/${s.gameId}/objects`, s.ally.h)).json()).toEqual([]);
    expect((await call('GET', `/games/${s.gameId}/objects`, guest)).statusCode).toBeGreaterThanOrEqual(400);
    // Inviter ensuite : l'hôte seulement, et jamais par QR.
    expect((await call('POST', '/me/sandbox/members', guest, { membershipIds: [s.other.id] })).statusCode).toBe(403);
    expect((await call('POST', '/me/sandbox/members', box.h, { membershipIds: [s.other.id, s.ally.id] })).statusCode).toBe(204);
    expect((await call('GET', '/me/sandboxes', s.other.h)).json()[0].membershipIds).toHaveLength(3);
    expect((await createInvite(app, box.h, box.id, { teamId: box.profile.team.id, level: 5 })).statusCode).toBe(403);
  });

  it('suit la partie : refusé hors jeu, fermé à la fin, effacé avec elle', async () => {
    const s = await setup();
    const box = await s.open([s.ally.id]);
    await s.status('running');
    await s.status('paused');
    expect((await call('POST', `/me/sandboxes/${box.id}/open`, s.ally.h)).statusCode).toBe(200);
    // Sans échéance tant que la partie vit.
    await purgeExpiredGames(app, new Date(Date.now() + 30 * 24 * 3600_000));
    expect(await app.db.select().from(games).where(eq(games.id, box.id))).toHaveLength(1);
    expect((await s.status('ended')).statusCode).toBe(200);
    expect((await call('GET', '/me/sandboxes', s.host.h)).statusCode).toBe(409);
    expect((await call('POST', '/me/sandboxes', s.host.h, {})).statusCode).toBe(409);
    // Lecture seule, le temps de garder son plan.
    expect((await call('GET', `/games/${box.id}/objects`, box.h)).statusCode).toBe(200);
    expect((await call('POST', '/me/sandbox/plan', box.h, { objects: [] })).statusCode).toBe(409);
    await deleteGames(app, [s.gameId]);
    expect(await app.db.select().from(games).where(eq(games.id, box.id))).toEqual([]);
    expect(await app.db.select().from(players).where(eq(players.id, s.host.playerId))).toEqual([]);
  });

  it('un joueur retiré de la partie sort du sandbox ; parti du sandbox, il peut être réinvité', async () => {
    const s = await setup();
    const box = await s.open([s.ally.id, s.other.id]);
    const enter = async (p: { h: Headers }) => bearer((await call('POST', `/me/sandboxes/${box.id}/open`, p.h)).json().token);
    const [ally, other] = [await enter(s.ally), await enter(s.other)];
    await call('POST', '/me/logout', s.ally.h);
    expect((await call('GET', '/me', ally)).statusCode).toBe(401);
    await call('POST', '/me/logout', other);
    expect((await call('GET', '/me', s.other.h)).statusCode).toBe(200);
    expect((await call('GET', '/me/sandboxes', s.other.h)).json()).toEqual([]);
    await call('POST', '/me/sandbox/members', box.h, { membershipIds: [s.other.id] });
    expect((await call('GET', '/me/sandboxes', s.other.h)).json()).toHaveLength(1);
  });
});
