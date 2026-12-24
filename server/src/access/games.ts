import { DEFAULT_QUICK_MESSAGES, brRulesOf, disabledFeaturesOf, escortRulesOf, rushRulesOf, commandRulesOf, mortarLinkOf, medicLinkOf, flagRulesOf, GAME_MODES, purgeDate, type GameMode } from '@bse/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Game, GameListItem } from '@bse/shared';
import type { Db } from '../db/client.js';
import { gameOrgas, games } from '../db/schema.js';
import type { Principal } from '../auth/sessions.js';
import { HttpError, notFound } from '../errors.js';

/**
 * Accès aux parties : point unique de vérification, partagé par toutes les
 * routes (et, en phase 3, par la diffusion temps réel). DECISIONS D3.
 */

/** Zoom de repli en escouades par défaut : ~ un terrain entier à l'écran. */
export const DEFAULT_AGGREGATION_ZOOM = 15;

/** Messages rapides de la partie (§4.8) ; la liste par défaut tant que l'orga n'a rien réglé. */
export function quickMessagesOf(settings: unknown): string[] {
  const list = (settings as { quickMessages?: unknown } | null)?.quickMessages;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : DEFAULT_QUICK_MESSAGES;
}

/** Modes de jeu activés (D71), lus dans les réglages de la partie. */
export function modesOf(settings: unknown): GameMode[] {
  const list = (settings as { modes?: unknown } | null)?.modes;
  return Array.isArray(list) ? list.filter((x): x is GameMode => (GAME_MODES as readonly unknown[]).includes(x)) : [];
}

const gameColumns = {
  id: games.id,
  name: games.name,
  description: games.description,
  status: games.status,
  timezone: games.timezone,
  startsAt: games.startsAt,
  endsAt: games.endsAt,
  bounds: sql<Game['bounds']>`ST_AsGeoJSON(${games.bounds})::json`,
  defaultBasemap: games.defaultBasemap,
  retentionDays: games.retentionDays,
  endedAt: games.endedAt,
  settings: games.settings,
  createdAt: games.createdAt,
};

type GameRow = { [K in keyof typeof gameColumns]: unknown } & Record<string, unknown>;

export function toGame(row: GameRow): Game {
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
  return {
    id: row.id as string,
    name: row.name as string,
    description: row.description as string,
    status: row.status as Game['status'],
    timezone: row.timezone as string,
    startsAt: iso(row.startsAt),
    endsAt: iso(row.endsAt),
    bounds: (row.bounds as Game['bounds']) ?? null,
    defaultBasemap: row.defaultBasemap as Game['defaultBasemap'],
    retentionDays: row.retentionDays as number,
    endedAt: iso(row.endedAt),
    purgeAt: iso(purgeDate((row.endedAt as Date | null) ?? null, row.retentionDays as number)),
    aggregationZoom: Number((row.settings as { aggregationZoom?: number } | null)?.aggregationZoom ?? DEFAULT_AGGREGATION_ZOOM),
    quickMessages: quickMessagesOf(row.settings),
    modes: modesOf(row.settings),
    flagRules: flagRulesOf((row.settings as { flagRules?: unknown } | null)?.flagRules),
    escortRules: escortRulesOf((row.settings as { escortRules?: unknown } | null)?.escortRules),
    rushRules: rushRulesOf((row.settings as { rushRules?: unknown } | null)?.rushRules),
    brRules: brRulesOf((row.settings as { brRules?: unknown } | null)?.brRules),
    commandRules: commandRulesOf((row.settings as { commandRules?: unknown } | null)?.commandRules),
    mortarLink: mortarLinkOf((row.settings as { mortarLink?: unknown } | null)?.mortarLink),
    medicLink: medicLinkOf((row.settings as { medicLink?: unknown } | null)?.medicLink),
    disabledFeatures: disabledFeaturesOf(row.settings),
    createdAt: iso(row.createdAt)!,
  };
}

export async function loadGame(db: Db, gameId: string): Promise<Game> {
  const [row] = await db.select(gameColumns).from(games).where(eq(games.id, gameId)).limit(1);
  if (!row) throw notFound('Partie introuvable.');
  return toGame(row);
}

export async function listGamesForAccount(db: Db, accountId: string, all: boolean): Promise<GameListItem[]> {
  // « games.id » en toutes lettres : Drizzle l'écrirait « id », celui de la table intérieure.
  const q = db
    .select({
      ...gameColumns,
      coverAt: sql<string | null>`(select to_char(c.updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from game_covers c where c.game_id = games.id)`,
      teamCount: sql<number>`(select count(*)::int from teams t where t.game_id = games.id)`,
      playerCount: sql<number>`(select count(*)::int from memberships m where m.game_id = games.id and m.removed_at is null)`,
    })
    .from(games);
  const rows = all
    ? await q.orderBy(sql`${games.createdAt} desc`)
    : await q
        .innerJoin(gameOrgas, and(eq(gameOrgas.gameId, games.id), eq(gameOrgas.accountId, accountId)))
        .orderBy(sql`${games.createdAt} desc`);
  return rows.map((r) => ({ ...toGame(r), coverAt: r.coverAt, teamCount: r.teamCount, playerCount: r.playerCount }));
}

export async function isGameOrga(db: Db, principal: Principal | null, gameId: string): Promise<boolean> {
  if (principal?.kind !== 'account') return false;
  if (principal.role === 'superadmin') return true;
  const [row] = await db
    .select({ gameId: gameOrgas.gameId })
    .from(gameOrgas)
    .where(and(eq(gameOrgas.gameId, gameId), eq(gameOrgas.accountId, principal.accountId)))
    .limit(1);
  return Boolean(row);
}

/**
 * Exige d'être orga de la partie. Un compte qui ne l'est pas reçoit 404 :
 * on ne révèle pas l'existence des parties des autres.
 */
export async function requireGameOrga(db: Db, principal: Principal | null, gameId: string): Promise<Game> {
  const game = await loadGame(db, gameId);
  if (!(await isGameOrga(db, principal, gameId))) throw notFound('Partie introuvable.');
  return game;
}

/** Une partie archivée est figée : consultable, plus modifiable (§3.1). */
export function assertMutable(game: Game): void {
  if (game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Cette partie est archivée : elle ne peut plus être modifiée.');
}
