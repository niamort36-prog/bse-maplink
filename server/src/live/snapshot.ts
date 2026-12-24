import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { LiveMember, LiveSnapshot, LiveUnit } from '@bse/shared';
import type { Db } from '../db/client.js';
import { games, memberships, players, positions, teams, units } from '../db/schema.js';
import type { Presence } from './presence.js';
import { DEFAULT_AGGREGATION_ZOOM, modesOf, quickMessagesOf } from '../access/games.js';
import { brRulesOf, disabledFeaturesOf, sandboxBlockedOf } from '@bse/shared';

/** Point de vue : l'orga voit tout ; un joueur voit son équipe (ou lui seul s'il n'en a pas). */
export type Viewer = { kind: 'orga' } | { kind: 'player'; teamId: string | null; membershipId: string };


const memberColumns = {
  membershipId: memberships.id,
  nickname: players.nickname,
  callsign: players.callsign,
  individualRole: players.individualRole,
  level: memberships.level,
  teamId: memberships.teamId,
  unitId: memberships.unitId,
  status: memberships.status,
  marshal: memberships.marshal,
  lon: sql<number | null>`ST_X(${positions.point})`,
  lat: sql<number | null>`ST_Y(${positions.point})`,
  accuracy: positions.accuracy,
  heading: positions.heading,
  recordedAt: positions.recordedAt,
};

type MemberRow = {
  membershipId: string;
  nickname: string;
  callsign: string | null;
  individualRole: string;
  level: number;
  teamId: string | null;
  unitId: string | null;
  status: LiveMember['status'];
  marshal: boolean;
  lon: number | null;
  lat: number | null;
  accuracy: number | null;
  heading: number | null;
  recordedAt: Date | null;
};

export function toLiveMember(row: MemberRow, presence: Presence): LiveMember {
  return {
    membershipId: row.membershipId,
    nickname: row.nickname,
    callsign: row.callsign,
    individualRole: row.individualRole as LiveMember['individualRole'],
    level: row.level,
    teamId: row.teamId,
    unitId: row.unitId,
    status: row.status,
    online: presence.isOnline(row.membershipId),
    ...(row.marshal ? { marshal: true } : {}),
    position:
      row.lon !== null && row.lat !== null && row.recordedAt
        ? { lon: Number(row.lon), lat: Number(row.lat), accuracy: row.accuracy, heading: row.heading, recordedAt: row.recordedAt.toISOString() }
        : null,
  };
}

export async function loadLiveMember(db: Db, presence: Presence, membershipId: string): Promise<LiveMember | null> {
  const [row] = await db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(players, eq(players.id, memberships.playerId))
    .leftJoin(positions, eq(positions.membershipId, memberships.id))
    .where(eq(memberships.id, membershipId));
  return row ? toLiveMember(row, presence) : null;
}

export async function buildSnapshot(db: Db, presence: Presence, gameId: string, viewer: Viewer): Promise<LiveSnapshot> {
  const [game] = await db.select({ status: games.status, settings: games.settings, kind: games.kind }).from(games).where(eq(games.id, gameId));
  // Un joueur voit son équipe (ou lui seul) et les Marshalls rendus visibles (D93).
  // Battle Royale en solo (D99) : un joueur ne voit que lui-même.
  const solo = modesOf(game?.settings).includes('br') && brRulesOf((game?.settings as { brRules?: unknown } | null)?.brRules).solo;
  const scope =
    viewer.kind === 'orga'
      ? undefined
      : or(
          viewer.teamId && !solo ? eq(memberships.teamId, viewer.teamId) : eq(memberships.id, viewer.membershipId),
          and(eq(memberships.marshal, true), eq(memberships.marshalVisible, true)),
        );

  const rows = await db
    .select(memberColumns)
    .from(memberships)
    .innerJoin(players, eq(players.id, memberships.playerId))
    .leftJoin(positions, eq(positions.membershipId, memberships.id))
    .where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt), scope))
    .orderBy(asc(memberships.level));

  const teamRows = await db
    .select({ id: teams.id, name: teams.name, color: teams.color })
    .from(teams)
    .where(viewer.kind === 'orga' ? eq(teams.gameId, gameId) : inArray(teams.id, viewer.teamId ? [viewer.teamId] : []))
    .orderBy(asc(teams.createdAt));

  const unitRows =
    viewer.kind === 'orga' || viewer.teamId
      ? await db
          .select()
          .from(units)
          .where(viewer.kind === 'orga' ? eq(units.gameId, gameId) : eq(units.teamId, viewer.teamId!))
          .orderBy(asc(units.createdAt))
      : [];

  const aggregationZoom = Number((game?.settings as { aggregationZoom?: number } | undefined)?.aggregationZoom ?? DEFAULT_AGGREGATION_ZOOM);

  return {
    gameId,
    gameStatus: game?.status ?? 'draft',
    serverTime: new Date().toISOString(),
    aggregationZoom,
    quickMessages: quickMessagesOf(game?.settings),
    disabledFeatures: game?.kind === 'sandbox' ? sandboxBlockedOf(game.settings) : disabledFeaturesOf(game?.settings),
    view: viewer.kind === 'orga' ? 'omniscient' : { teamId: viewer.teamId },
    teams: teamRows,
    units: unitRows.map(
      (u): LiveUnit => ({
        id: u.id,
        teamId: u.teamId,
        parentId: u.parentId,
        kind: u.kind,
        name: u.name,
        radioFrequency: u.radioFrequency,
        leaderMembershipId: u.leaderMembershipId,
        symbol: u.symbol,
        color: u.color,
      }),
    ),
    members: rows.map((r) => toLiveMember(r, presence)),
  };
}
