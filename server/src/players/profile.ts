import { and, eq, sql } from 'drizzle-orm';
import type { Game, PlayerProfile } from '@bse/shared';
import type { Db } from '../db/client.js';
import { games, memberships, players, ranks, teams, units } from '../db/schema.js';
import { notFound } from '../errors.js';

/** Profil complet d'un membre : ce que l'app joueur affiche et garde hors ligne. */
export async function loadProfile(db: Db, membershipId: string): Promise<PlayerProfile> {
  const [row] = await db
    .select({
      membershipId: memberships.id,
      playerId: players.id,
      nickname: players.nickname,
      callsign: players.callsign,
      individualRole: players.individualRole,
      level: memberships.level,
      marshal: memberships.marshal,
      marshalVisible: memberships.marshalVisible,
      rankLabel: ranks.label,
      gameId: games.id,
      gameName: games.name,
      gameStatus: games.status,
      gameBounds: sql<Game['bounds']>`ST_AsGeoJSON(${games.bounds})::json`,
      gameBasemap: games.defaultBasemap,
      gameKind: games.kind,
      parentGameId: games.parentGameId,
      gameExpiresAt: games.expiresAt,
      teamId: teams.id,
      teamName: teams.name,
      unitId: units.id,
      unitName: units.name,
    })
    .from(memberships)
    .innerJoin(players, eq(players.id, memberships.playerId))
    .innerJoin(games, eq(games.id, memberships.gameId))
    .leftJoin(ranks, and(eq(ranks.gameId, memberships.gameId), eq(ranks.level, memberships.level)))
    .leftJoin(teams, eq(teams.id, memberships.teamId))
    .leftJoin(units, eq(units.id, memberships.unitId))
    .where(eq(memberships.id, membershipId))
    .limit(1);
  if (!row) throw notFound('Membre introuvable.');
  return {
    membershipId: row.membershipId,
    playerId: row.playerId,
    nickname: row.nickname,
    callsign: row.callsign,
    individualRole: row.individualRole as PlayerProfile['individualRole'],
    level: row.level,
    rankLabel: row.marshal ? 'Marshall' : (row.rankLabel ?? `Niveau ${row.level}`),
    game: {
      id: row.gameId,
      name: row.gameName,
      status: row.gameStatus,
      bounds: row.gameBounds ?? null,
      defaultBasemap: row.gameBasemap as Game['defaultBasemap'],
      quick: row.gameKind !== 'standard',
      sandbox: row.gameKind === 'sandbox',
      parentId: row.parentGameId,
      expiresAt: row.gameExpiresAt?.toISOString() ?? null,
    },
    team: row.teamId && row.teamName ? { id: row.teamId, name: row.teamName } : null,
    unit: row.unitId && row.unitName ? { id: row.unitId, name: row.unitName } : null,
    ...(row.marshal ? { marshal: true, marshalVisible: row.marshalVisible } : {}),
  };
}
