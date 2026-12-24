import type { FastifyInstance } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import { games, memberships, players, sessions } from '../db/schema.js';
import { logEvent } from './journal.js';
import { rooms } from './rooms.js';

/**
 * Sortie d'un membre de la partie (§3.7, D63) : retiré par l'orga (`player_removed`)
 * ou parti de lui-même par « Quitter » (`player_left`). Sessions fermées, symbole
 * effacé chez ceux qui le voyaient, historique conservé pour le replay.
 * Renvoie false si le membre n'existait pas ou était déjà sorti.
 */
export async function removeMember(
  app: FastifyInstance,
  gameId: string,
  membershipId: string,
  type: 'player_removed' | 'player_left',
): Promise<boolean> {
  const [m] = await app.db
    .update(memberships)
    .set({ removedAt: new Date() })
    .where(and(eq(memberships.id, membershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)))
    .returning({ teamId: memberships.teamId, playerId: memberships.playerId });
  if (!m) return false;
  const [pl] = await app.db.select({ nickname: players.nickname }).from(players).where(eq(players.id, m.playerId));
  // Parti de lui-même : `removedAt` ferme déjà tout, sauf le replay de la partie une fois terminée (resolveFormer, D128).
  if (type === 'player_removed') await app.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.membershipId, membershipId));
  await logEvent(app, { gameId, type, payload: { membershipId, nickname: pl?.nickname ?? null } });
  app.live.forget(membershipId);
  app.stances.forget(membershipId);
  app.io.to(rooms.orga(gameId)).to(m.teamId ? rooms.team(m.teamId) : rooms.player(membershipId)).emit('member:removed', { membershipId });
  app.io.in(rooms.player(membershipId)).disconnectSockets(true);
  // Sorti de la partie : il ne voit plus non plus les sandbox ouverts depuis elle (D126).
  const linked = await app.db
    .select({ id: memberships.id, gameId: memberships.gameId })
    .from(memberships)
    .innerJoin(games, eq(games.id, memberships.gameId))
    .where(and(eq(games.parentGameId, gameId), eq(memberships.playerId, m.playerId), isNull(memberships.removedAt)));
  for (const s of linked) await removeMember(app, s.gameId, s.id, type);
  return true;
}
