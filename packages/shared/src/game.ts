import { z } from 'zod';

/** Cycle de vie d'une partie (§3.1). */
export const GAME_STATUSES = ['draft', 'open', 'running', 'paused', 'ended', 'archived'] as const;
export const gameStatusSchema = z.enum(GAME_STATUSES);
export type GameStatus = z.infer<typeof gameStatusSchema>;

/** Transitions autorisées. Une partie archivée reste consultable (lecture seule). */
export const GAME_TRANSITIONS: Record<GameStatus, readonly GameStatus[]> = {
  draft: ['open', 'archived'],
  open: ['running', 'draft', 'archived'],
  running: ['paused', 'ended'],
  paused: ['running', 'ended'],
  ended: ['archived'],
  archived: [],
};

export function canTransition(from: GameStatus, to: GameStatus): boolean {
  return GAME_TRANSITIONS[from].includes(to);
}

export const BASEMAP_IDS = ['ign-plan', 'ign-ortho', 'ign-relief', 'osm'] as const;
export const basemapIdSchema = z.enum(BASEMAP_IDS);
export type BasemapId = z.infer<typeof basemapIdSchema>;
