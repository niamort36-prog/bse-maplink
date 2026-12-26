import type { Flag, FlagState, LiveMember, MapObject, Message, Order, PerkGrant, PerkId, PlayerProfile, Scoreboard, Zone } from '@bse/shared';
import { flagRulesSchema, mapObjectStyleSchema, zoneStyleSchema } from '@bse/shared';
import { destination, type LonLat } from '@web/objects/geometry';
import type { CampState } from '../protocol';

export const NOW = Date.parse('2026-12-25T12:00:00Z');
export const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
export const CENTER: LonLat = [1.6, 45.8];
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const GAME = uuid(1);
export const ME = uuid(2);
export const TEAM = uuid(3);

export const square = (center: LonLat, half: number): LonLat[] => {
  const c = [45, 135, 225, 315].map((b) => destination(center, b, half * Math.SQRT2));
  return [...c, c[0]!];
};

export const profile = (extra: Partial<PlayerProfile> = {}): PlayerProfile => ({
  membershipId: ME,
  playerId: uuid(4),
  nickname: 'Faucon (IA)',
  callsign: 'Faucon',
  individualRole: 'leader',
  level: 2,
  rankLabel: 'Commandant',
  game: { id: GAME, name: 'Essai', status: 'running', bounds: null, defaultBasemap: 'ign-plan', quick: false, expiresAt: null },
  team: { id: TEAM, name: 'Bleus' },
  unit: null,
  ...extra,
});

export const member = (n: number, extra: Partial<LiveMember> = {}): LiveMember => ({
  membershipId: uuid(100 + n),
  nickname: `Joueur${n}`,
  callsign: null,
  individualRole: 'rifleman',
  level: 5,
  teamId: TEAM,
  unitId: uuid(50),
  status: 'alive',
  online: true,
  position: { lon: CENTER[0], lat: CENTER[1], accuracy: 5, heading: null, recordedAt: ago(0) },
  ...extra,
});

export const zone = (n: number, type: Zone['type'], center: LonLat, extra: Partial<Zone> = {}): Zone => ({
  id: uuid(200 + n),
  gameId: GAME,
  name: `Zone${n}`,
  shape: 'polygon',
  type,
  geometry: { type: 'Polygon', coordinates: [square(center, 100)] },
  style: zoneStyleSchema.parse({}),
  visibility: { mode: 'all', teamIds: [] },
  triggers: [],
  createdAt: ago(60),
  updatedAt: ago(60),
  ...extra,
});

export const marker = (n: number, at: LonLat, extra: Partial<MapObject> = {}): MapObject => ({
  id: uuid(300 + n),
  gameId: GAME,
  kind: 'marker',
  geometry: { type: 'Point', coordinates: at },
  style: mapObjectStyleSchema.parse({ iconKey: 'infantry', affiliation: 'hostile' }),
  label: 'Contact',
  comment: '',
  shareScope: 'team',
  teamId: TEAM,
  unitId: null,
  recipientMembershipId: null,
  ownerMembershipId: uuid(101),
  ownerName: 'Joueur1',
  createdAt: ago(1),
  updatedAt: ago(1),
  ...extra,
});

export const message = (n: number, body: string): Message => ({
  id: uuid(400 + n),
  gameId: GAME,
  channel: 'team',
  teamId: TEAM,
  unitId: null,
  recipientMembershipId: null,
  senderMembershipId: uuid(101),
  senderName: 'Joueur1',
  body,
  position: null,
  createdAt: ago(1),
  readBy: [],
});

export const order = (n: number, kind: Order['kind'], ackAt: string | null = null): Order => ({
  id: uuid(500 + n),
  gameId: GAME,
  teamId: kind === 'order' ? TEAM : null,
  kind,
  unitId: null,
  unitName: null,
  channel: null,
  senderMembershipId: null,
  senderName: 'Orga',
  body: 'Consigne',
  position: null,
  createdAt: ago(1),
  recipients: [{ membershipId: ME, name: 'Faucon', ackAt }],
});

export const state = (extra: Partial<CampState> = {}): CampState => ({
  profile: profile(),
  live: {
    gameId: GAME,
    gameStatus: 'running',
    serverTime: ago(0),
    aggregationZoom: 15,
    quickMessages: [],
    view: { teamId: TEAM },
    teams: [{ id: TEAM, name: 'Bleus', color: '#3B82F6' }],
    units: [{ id: uuid(50), teamId: TEAM, parentId: null, kind: 'squad', name: 'Alpha', radioFrequency: null, leaderMembershipId: uuid(101), symbol: 'infantry', color: null }],
    members: [member(1), member(2, { status: 'hit' })],
  },
  objects: [],
  zones: [],
  flags: [],
  messages: [],
  orders: [],
  droneContacts: [],
  ...extra,
});

export const flag = (n: number, at: LonLat, owner: string | null, extra: Partial<Flag> = {}): Flag => ({
  id: uuid(600 + n), gameId: GAME, name: `Drapeau${n}`, position: [...at], ownerTeamId: owner, orgaLocked: false, prerequisites: { flagIds: [], mode: 'all', byTeam: {} }, tagId: null, hasQr: true, value: 1, capturedAt: null, updatedAt: ago(5), ...extra,
});
export const flagState = (rules: object = {}, score: Partial<Scoreboard> = {}): FlagState => ({ rules: flagRulesSchema.parse(rules), captures: [], score: { enabled: false, scores: [], playedMs: 0, victory: null, at: ago(0), ...score } });
export const grant = (perkId: PerkId, extra: Partial<PerkGrant> = {}): PerkGrant => ({ id: uuid(700), gameId: GAME, teamId: TEAM, perkId, uses: 2, allowedLevels: [2], cooldownSec: 0, params: {}, used: 0, readyAt: null, ...extra });
