import { and, eq, inArray, isNotNull, lt, notExists, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { games, memberships, players } from '../db/schema.js';
import { rooms } from '../live/rooms.js';

/*
 * Effacement des parties (§9, D68). Supprimer la ligne `games` emporte tout son
 * historique en cascade : positions, journal, chat, objets, photos, zones,
 * perks, drones, invitations, sessions. Les joueurs qui n'ont plus aucune
 * partie disparaissent aussi (ils n'ont pas de compte, D59).
 */

const PURGE_EVERY_MS = 10 * 60 * 1000;

/** Efface ces parties et les joueurs devenus orphelins ; coupe les appareils encore connectés. */
export async function deleteGames(app: FastifyInstance, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const playerIds = (await app.db.select({ id: memberships.playerId }).from(memberships).where(inArray(memberships.gameId, ids))).map((r) => r.id);
  const linked = await app.db.select({ id: games.id }).from(games).where(inArray(games.parentGameId, ids));
  // Leur session n'existe plus : au /me suivant (401), ils l'oublient.
  for (const id of [...ids, ...linked.map((g) => g.id)]) app.io.in(rooms.game(id)).disconnectSockets(true);
  await app.db.delete(games).where(inArray(games.id, ids));
  if (playerIds.length) {
    await app.db
      .delete(players)
      .where(and(inArray(players.id, playerIds), notExists(app.db.select({ x: sql`1` }).from(memberships).where(eq(memberships.playerId, players.id)))));
  }
}

/**
 * Parties échues : sorties rapides (D59) et sandbox (D125) passé leur échéance, et parties
 * finies depuis plus longtemps que leur durée de conservation (§9).
 */
export async function purgeExpiredGames(app: FastifyInstance, now = new Date()): Promise<{ quick: number; standard: number }> {
  const expired = await app.db
    .select({ id: games.id, kind: games.kind })
    .from(games)
    .where(
      or(
        and(inArray(games.kind, ['quick', 'sandbox']), lt(games.expiresAt, now)),
        and(
          eq(games.kind, 'standard'),
          isNotNull(games.endedAt),
          sql`${games.endedAt} + make_interval(days => ${games.retentionDays}) < ${now.toISOString()}::timestamptz`,
        ),
      ),
    );
  if (expired.length === 0) return { quick: 0, standard: 0 };
  await deleteGames(app, expired.map((g) => g.id));
  const quick = expired.filter((g) => g.kind !== 'standard').length;
  const result = { quick, standard: expired.length - quick };
  app.log.info(result, 'parties échues effacées');
  return result;
}

/** Purge au démarrage, puis toutes les 10 min. */
export function schedulePurge(app: FastifyInstance): void {
  let timer: NodeJS.Timeout | null = null;
  app.addHook('onReady', async () => {
    const run = () => void purgeExpiredGames(app).catch((err: unknown) => app.log.error(err));
    run();
    timer = setInterval(run, PURGE_EVERY_MS);
  });
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
  });
}
