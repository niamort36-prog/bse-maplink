import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type { GameStatus } from '@bse/shared';
import { games } from '../db/schema.js';
import { closeGameSandboxes } from '../quick/game-sandbox.js';
import { logEvent } from '../live/journal.js';

/**
 * Change le statut d'une partie (transition déjà vérifiée) : conservation,
 * temps réel, repère du replay, score des drapeaux. Sert à la route et à la
 * fin automatique sur victoire (D76).
 */
export async function applyGameStatus(app: FastifyInstance, game: { id: string; status: GameStatus; endedAt: string | null }, to: GameStatus): Promise<void> {
  const now = new Date();
  // Fin de partie : départ de la durée de conservation (§9). Une partie archivée sans avoir été jouée part de l'archivage.
  const ended = to === 'ended' || (to === 'archived' && !game.endedAt) ? { endedAt: now } : {};
  await app.db.update(games).set({ status: to, updatedAt: now, ...ended }).where(eq(games.id, game.id));
  // Avant de prévenir : un téléphone qui relit ses ordres ne doit pas retrouver l'arrêt.
  if (to !== 'paused') await app.chat.endStops(game.id, to);
  app.live.gameStatusChanged(game.id, to);
  // Repère du replay (§3.8 : début et fin de phase).
  await logEvent(app, { gameId: game.id, type: 'game_status', payload: { from: game.status, status: to }, isKeyEvent: true });
  await app.scores?.onStatus(game.id, to);
  await app.escort?.onStatus(game.id, to);
  await app.rush?.onStatus(game.id, to);
  await app.br?.onStatus(game.id, to);
  await app.missions?.onStatus(game.id, to);
  app.stances?.onStatus(game.id, to);
  if (to === 'ended' || to === 'archived') await closeGameSandboxes(app, game.id);
}
