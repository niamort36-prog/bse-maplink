import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { games, players, positionHistory } from '../db/schema.js';
import { purgeExpiredGames } from '../games/purge.js';
import { createInvite, join, newOrga, openGameWithTeams, testApp, type Headers } from './helpers.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(async () => {
  await app.close();
});

const DAY = 24 * 3600_000;
const status = (orga: Headers, gameId: string, to: string) =>
  app.inject({ method: 'POST', url: `/api/v1/games/${gameId}/status`, headers: orga, payload: { status: to } });
const getGame = async (orga: Headers, gameId: string) => (await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}`, headers: orga })).json();
const exists = async (gameId: string) => (await app.db.select({ id: games.id }).from(games).where(eq(games.id, gameId))).length === 1;

/** Partie jouée par un joueur qui a envoyé une position, puis terminée. */
async function playedGame(orga: Headers) {
  const { gameId, blueId } = await openGameWithTeams(app, orga);
  const player = (await join(app, (await createInvite(app, orga, gameId, { teamId: blueId, level: 5 })).json().token, 'Vétéran')).headers!;
  await status(orga, gameId, 'running');
  const pos = await app.inject({ method: 'POST', url: '/api/v1/me/position', headers: player, payload: { lat: 47.09, lon: 2.4, accuracy: 5 } });
  expect(pos.statusCode).toBeLessThan(300);
  await status(orga, gameId, 'ended');
  return { gameId, player };
}

describe('conservation et effacement des parties (§9, D68)', () => {
  it("la fin de partie fixe la date d'effacement : fin + durée de conservation", async () => {
    const orga = await newOrga(app);
    const { gameId } = await playedGame(orga);
    const game = await getGame(orga, gameId);
    expect(game.endedAt).not.toBeNull();
    expect(Date.parse(game.purgeAt) - Date.parse(game.endedAt)).toBe(90 * DAY);
    // Archivée, la durée reste réglable (et seulement elle).
    await status(orga, gameId, 'archived');
    const patch = await app.inject({ method: 'PATCH', url: `/api/v1/games/${gameId}`, headers: orga, payload: { retentionDays: 30 } });
    expect(patch.statusCode).toBe(200);
    expect(Date.parse(patch.json().purgeAt) - Date.parse(game.endedAt)).toBe(30 * DAY);
    const rename = await app.inject({ method: 'PATCH', url: `/api/v1/games/${gameId}`, headers: orga, payload: { name: 'Autre nom' } });
    expect(rename.statusCode).toBe(409);
  });

  it('la purge efface la partie échue, son historique et ses joueurs, pas avant', async () => {
    const orga = await newOrga(app);
    await app.inject({ method: 'POST', url: '/api/v1/games', headers: orga, payload: { name: 'Brouillon' } });
    const { gameId, player } = await playedGame(orga);
    await app.inject({ method: 'PATCH', url: `/api/v1/games/${gameId}`, headers: orga, payload: { retentionDays: 7 } });
    const me = (await app.inject({ method: 'GET', url: '/api/v1/me', headers: player })).json();
    expect((await app.db.select().from(positionHistory).where(eq(positionHistory.gameId, gameId))).length).toBeGreaterThan(0);

    await purgeExpiredGames(app, new Date(Date.now() + 6 * DAY));
    expect(await exists(gameId)).toBe(true);

    await purgeExpiredGames(app, new Date(Date.now() + 8 * DAY));
    expect(await exists(gameId)).toBe(false);
    expect(await app.db.select().from(positionHistory).where(eq(positionHistory.gameId, gameId))).toEqual([]);
    expect(await app.db.select().from(players).where(eq(players.id, me.playerId))).toEqual([]);
    expect((await app.inject({ method: 'GET', url: '/api/v1/me', headers: player })).statusCode).toBe(401);
  });

  it("l'orga supprime une partie, jamais en plein jeu ; un autre orga ne la voit pas", async () => {
    const orga = await newOrga(app);
    const { gameId } = await openGameWithTeams(app, orga);
    const del = () => app.inject({ method: 'DELETE', url: `/api/v1/games/${gameId}`, headers: orga });
    await status(orga, gameId, 'running');
    const refused = await del();
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe('GAME_RUNNING');
    const stranger = await newOrga(app);
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/games/${gameId}`, headers: stranger })).statusCode).toBe(404);
    await status(orga, gameId, 'ended');
    expect((await del()).statusCode).toBe(204);
    expect(await exists(gameId)).toBe(false);
    expect((await app.inject({ method: 'GET', url: `/api/v1/games/${gameId}`, headers: orga })).statusCode).toBe(404);
  });
});
