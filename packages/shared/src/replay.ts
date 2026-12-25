import { z } from 'zod';
import { frontFields } from './front.js';
import { distanceMeters } from './geo.js';
import { liveTeamSchema, liveUnitSchema, type LiveMember, type LiveSnapshot, type LiveUnit, type PlayerStatus } from './live.js';
import { mapObjectSchema, type MapObject } from './map-objects.js';
import { replayFlagVersionSchema } from './flags.js';
import { rushRulesSchema } from './rush.js';
import { brRulesSchema, brGridSchema } from './br.js';
import { overlaySchema } from './overlay.js';
import { perkActivationSchema, perkAudienceTeams, type PerkActivation, type PerkId } from './perks.js';
import { INDIVIDUAL_ROLES, polygonSchema } from './schemas.js';
import { BASEMAP_IDS, GAME_STATUSES } from './game.js';
import { messageSchema } from './chat.js';
import { journalEntrySchema, canSeeZone, zoneSchema, type Zone } from './zones.js';

/**
 * Replay de partie (§3.8). Le serveur livre l'historique brut (une fois les
 * métadonnées, puis les positions par tranches) ; ces fonctions pures
 * reconstituent l'état de la carte à n'importe quel instant.
 */

/* ---------- Format ---------- */

export const replayMemberSchema = z.object({
  membershipId: z.uuid(),
  nickname: z.string(),
  callsign: z.string().nullable(),
  individualRole: z.enum(INDIVIDUAL_ROLES),
  level: z.number().int(),
  teamId: z.uuid().nullable(),
  unitId: z.uuid().nullable(),
  removedAt: z.string().nullable(),
});
export type ReplayMember = z.infer<typeof replayMemberSchema>;

export const replayEventSchema = journalEntrySchema.extend({
  /** Équipes qui voyaient l'événement ; null = orgas seulement (pour la vue « comme l'équipe X »). */
  visibleToTeamIds: z.array(z.uuid()).nullable(),
});
export type ReplayEvent = z.infer<typeof replayEventSchema>;

export const replayObjectVersionSchema = z.object({
  objectId: z.uuid(),
  action: z.enum(['create', 'update', 'delete']),
  at: z.string(),
  object: mapObjectSchema,
});
export type ReplayObjectVersion = z.infer<typeof replayObjectVersionSchema>;

/** Version d'une zone ; `zone: null` = supprimée à cet instant. */
export const replayZoneVersionSchema = z.object({ zoneId: z.uuid(), at: z.string(), zone: zoneSchema.nullable() });
export type ReplayZoneVersion = z.infer<typeof replayZoneVersionSchema>;

/** Début et fin gardés par l'orga (D124). */
export const replayTrimSchema = z
  .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
  .refine((r) => Date.parse(r.from) < Date.parse(r.to), { message: 'La fin doit venir après le début.', path: ['to'] });
export type ReplayTrim = z.infer<typeof replayTrimSchema>;
/** Une partie finie seulement : avant, la découpe cacherait la suite. */
export const canTrimReplay = (status: string) => status === 'ended' || status === 'archived';

export const replayMetaSchema = z.object({
  game: z.object({
    id: z.uuid(),
    name: z.string(),
    status: z.string(),
    bounds: polygonSchema.nullable(),
    defaultBasemap: z.enum(BASEMAP_IDS),
    aggregationZoom: z.number(),
  }),
  /** Début et fin à rejouer : tout l'enregistrement, ou la découpe de l'orga. Le journal d'avant `from` sert à l'état de départ. */
  from: z.string(),
  to: z.string(),
  /** Découpe enregistrée (D124), même quand on demande tout l'enregistrement. */
  trim: z.object({ from: z.string(), to: z.string() }).nullable().default(null),
  teams: z.array(liveTeamSchema),
  /** ORBAT final : l'arbre n'est pas historisé (D52). */
  units: z.array(liveUnitSchema),
  members: z.array(replayMemberSchema),
  events: z.array(replayEventSchema),
  objects: z.array(replayObjectVersionSchema),
  zones: z.array(replayZoneVersionSchema),
  perks: z.array(perkActivationSchema),
  /** Drapeaux (D71) : chaque version notée au journal. Absent des exports plus anciens. */
  flags: z.array(replayFlagVersionSchema).default([]),
  /** Ruée (D87) : règles finales (les prises viennent du journal). Absent hors Ruée et des exports plus anciens. */
  rush: z.object({ rules: rushRulesSchema }).nullable().default(null),
  /** Battle Royale (D99) : règles finales, centre par défaut et quadrillage ; le reste vient du journal. */
  br: z
    .object({ rules: brRulesSchema, defaultCenter: z.tuple([z.number(), z.number()]).nullable(), grid: brGridSchema.nullable() })
    .nullable()
    .default(null),
  /** Images superposées (D100), dans leur dernier état. Absent des exports plus anciens. */
  overlays: z.array(overlaySchema).default([]),
  /** Ligne de front des drapeaux affichée pendant la partie (D91). */
  flagFront: z.boolean().default(false),
  /** Zone et remplissage de cette ligne (D143). Absents des exports plus anciens. */
  flagFrontZone: z.object(frontFields).nullable().default(null),
  messages: z.array(messageSchema),
});
export type ReplayMeta = z.infer<typeof replayMetaSchema>;

/** Un point : [instant en ms, lon, lat, cap|null]. Compact : une partie compte des centaines de milliers de points. */
export type TrackPoint = [number, number, number, number | null];
export const trackPointSchema = z.array(z.number().nullable()).min(3).max(4);
export const replayChunkSchema = z.object({
  from: z.string(),
  to: z.string(),
  /** Par membre, ses points dans la tranche, précédés du dernier point d'avant (pour interpoler dès le début). */
  tracks: z.record(z.string(), z.array(trackPointSchema)),
});
export type ReplayChunk = { from: string; to: string; tracks: Record<string, TrackPoint[]> };

export const REPLAY_FILE_FORMAT = 'bse-replay' as const;
export const replayFileSchema = z.object({
  format: z.literal(REPLAY_FILE_FORMAT),
  version: z.literal(1),
  exportedAt: z.string(),
  meta: replayMetaSchema,
  tracks: z.record(z.string(), z.array(trackPointSchema)),
});
export type ReplayFile = { format: typeof REPLAY_FILE_FORMAT; version: 1; exportedAt: string; meta: ReplayMeta; tracks: Record<string, TrackPoint[]> };

/** La partie d'un joueur, même quittée (D128) : de quoi afficher sa fin et le temps restant avant effacement. */
export const playerGameSchema = z.object({ id: z.uuid(), name: z.string(), status: z.enum(GAME_STATUSES), endedAt: z.string().nullable(), purgeAt: z.string().nullable() });
export type PlayerGame = z.infer<typeof playerGameSchema>;

/** Tranche maximale servie d'un coup. */
export const REPLAY_CHUNK_MAX_MS = 2 * 3600_000;
export const REPLAY_SPEEDS = [1, 2, 5, 10, 30, 60] as const;

/* ---------- Positions ---------- */

/** Au-delà de cet écart entre deux points, on n'interpole plus : le joueur reste sur place. */
export const REPLAY_INTERPOLATE_MAX_MS = 120_000;
/** Sans point depuis ce délai, le joueur disparaît de la carte de rejeu. */
export const REPLAY_HIDE_AFTER_MS = 10 * 60_000;
/** Moins frais que ça : affiché estompé, comme en direct. */
export const REPLAY_STALE_AFTER_MS = 90_000;

/** Le jeu lui-même : du premier « en cours » au dernier « terminée » du journal, dans les bornes de l'enregistrement. Pur. */
export function playedSpan(events: readonly ReplayEvent[], from: number, to: number): { from: number; to: number } {
  const at = (status: string) => events.filter((e) => e.type === 'game_status' && e.payload.status === status).map((e) => Date.parse(e.occurredAt));
  const start = Math.max(from, at('running')[0] ?? from);
  const end = Math.min(to, at('ended').at(-1) ?? to);
  return start < end ? { from: start, to: end } : { from, to };
}

/** Fusionne des points (déjà triés ou non) dans une piste triée, sans doublon d'instant. Pur. */
export function mergeTrack(track: readonly TrackPoint[], points: readonly TrackPoint[]): TrackPoint[] {
  // Chargement dans l'ordre (longues parties) : on ajoute à la suite, sans tout retrier. Le premier point peut répéter le dernier.
  const last = track.at(-1);
  if (last && points.length > 0 && points[0]![0] >= last[0] && points.every((p, i) => i === 0 || p[0] > points[i - 1]![0])) {
    return [...track, ...(points[0]![0] === last[0] ? points.slice(1) : points)];
  }
  const byTime = new Map<number, TrackPoint>();
  for (const p of track) byTime.set(p[0], p);
  for (const p of points) byTime.set(p[0], p);
  return [...byTime.values()].sort((a, b) => a[0] - b[0]);
}

/** Index du dernier point à l'instant `t` ou avant (−1 s'il n'y en a pas). Recherche dichotomique. */
export function lastIndexAt(track: readonly TrackPoint[], t: number): number {
  let lo = 0;
  let hi = track.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]![0] <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

export interface ReplayPosition {
  lon: number;
  lat: number;
  heading: number | null;
  /** Instant du dernier point réel. */
  at: number;
}

/**
 * Position à l'instant `t`, interpolée entre deux points proches (§3.8 :
 * animation fluide). Null avant le premier point ou après une longue absence.
 */
export function positionAt(track: readonly TrackPoint[], t: number): ReplayPosition | null {
  const i = lastIndexAt(track, t);
  if (i < 0) return null;
  const a = track[i]!;
  if (t - a[0] > REPLAY_HIDE_AFTER_MS) return null;
  const b = track[i + 1];
  if (!b || b[0] - a[0] > REPLAY_INTERPOLATE_MAX_MS || b[0] === a[0]) return { lon: a[1], lat: a[2], heading: a[3], at: a[0] };
  const k = (t - a[0]) / (b[0] - a[0]);
  return { lon: a[1] + (b[1] - a[1]) * k, lat: a[2] + (b[2] - a[2]) * k, heading: a[3], at: a[0] };
}

/** Traînée : les points des `windowMs` dernières millisecondes, terminée à la position interpolée. Pur. */
export function trailAt(track: readonly TrackPoint[], t: number, windowMs: number): [number, number][] {
  const end = lastIndexAt(track, t);
  if (end < 0) return [];
  const start = Math.max(0, lastIndexAt(track, t - windowMs) + 1);
  const line: [number, number][] = [];
  for (let i = start; i <= end; i++) {
    const p = track[i]!;
    // Une coupure longue casse la traînée : on ne relie pas deux points éloignés dans le temps.
    if (i > start && p[0] - track[i - 1]![0] > REPLAY_HIDE_AFTER_MS) line.length = 0;
    line.push([p[1], p[2]]);
  }
  const now = positionAt(track, t);
  if (now) line.push([now.lon, now.lat]);
  return line.length >= 2 ? line : [];
}

/* ---------- État à l'instant t ---------- */

/** Statut d'un joueur à l'instant `t`, d'après les événements `player_status` (triés). */
export function statusesAt(events: readonly ReplayEvent[], t: number): Map<string, PlayerStatus> {
  const out = new Map<string, PlayerStatus>();
  for (const e of events) {
    if (Date.parse(e.occurredAt) > t) break;
    if (e.type === 'player_status') out.set(String(e.payload.membershipId), e.payload.status as PlayerStatus);
  }
  return out;
}

/** Marqueurs et dessins présents à l'instant `t` : dernière version de chacun, sauf s'il a été supprimé. Pur. */
export function objectsAt(versions: readonly ReplayObjectVersion[], t: number): MapObject[] {
  const last = new Map<string, ReplayObjectVersion>();
  for (const v of versions) {
    if (Date.parse(v.at) > t) continue;
    const prev = last.get(v.objectId);
    if (!prev || Date.parse(prev.at) <= Date.parse(v.at)) last.set(v.objectId, v);
  }
  return [...last.values()].filter((v) => v.action !== 'delete').map((v) => v.object);
}

/** Zones présentes à l'instant `t`. Pur. */
export function zonesAt(versions: readonly ReplayZoneVersion[], t: number): Zone[] {
  const last = new Map<string, ReplayZoneVersion>();
  for (const v of versions) {
    if (Date.parse(v.at) > t) continue;
    const prev = last.get(v.zoneId);
    if (!prev || Date.parse(prev.at) <= Date.parse(v.at)) last.set(v.zoneId, v);
  }
  return [...last.values()].flatMap((v) => (v.zone ? [v.zone] : []));
}

/**
 * Perks tels qu'ils étaient à l'instant `t` : lancés, pas encore finis ni
 * annulés ; une neutralisation n'apparaît qu'à partir de son heure. Pur.
 */
export function perksAt(perks: readonly PerkActivation[], t: number): PerkActivation[] {
  return perks
    .filter((a) => {
      const end = Math.min(Date.parse(a.endsAt), a.cancelledAt ? Date.parse(a.cancelledAt) : Infinity);
      return Date.parse(a.createdAt) <= t && t < end;
    })
    .map((a) => ({ ...a, cancelledAt: null, neutralizedAt: a.neutralizedAt && Date.parse(a.neutralizedAt) <= t ? a.neutralizedAt : null }));
}

/* ---------- Point de vue ---------- */

/** Vue globale (`null`) ou « comme l'équipe X la voyait » (§3.8). */
export type ReplayView = string | null;

/**
 * L'équipe X voyait-elle ce joueur ? Ses coéquipiers toujours ; un ennemi
 * seulement dans le cercle d'un de ses drones actifs et non brouillés, ou
 * partout pendant le passage d'un de ses satellites (§5).
 */
export function memberVisibleTo(view: ReplayView, member: { teamId: string | null }, pos: { lon: number; lat: number }, activePerks: readonly PerkActivation[], t: number): boolean {
  if (view === null || member.teamId === view) return true;
  return activePerks.some(
    (a) =>
      (a.perkId === 'satellite' && a.teamId === view && Date.parse(a.startsAt) <= t) ||
      (a.perkId === 'drone' &&
      a.teamId === view &&
      !a.neutralizedAt &&
      Date.parse(a.startsAt) <= t &&
      distanceMeters({ lon: a.center[0], lat: a.center[1] }, pos) <= a.radius),
  );
}

/** Un objet de carte vu par l'équipe X : ceux de ses membres (chacun voyait au moins les siens). */
export const objectVisibleTo = (view: ReplayView, o: MapObject) => view === null || o.shareScope === 'all' || o.teamId === view;

export const zoneVisibleTo = (view: ReplayView, z: Zone) => view === null || canSeeZone({ kind: 'member', teamId: view }, z.visibility);

export const perkVisibleTo = (view: ReplayView, a: PerkActivation, teamIds: readonly string[]) =>
  view === null || perkAudienceTeams({ perkId: a.perkId as PerkId, teamId: a.teamId, params: a.params }, teamIds).includes(view);

export const eventVisibleTo = (view: ReplayView, e: ReplayEvent) => view === null || (e.visibleToTeamIds ?? []).includes(view);

/* ---------- Couleurs (§4.3) ---------- */

export const BLUFOR_COLOR = '#4DA3FF';
/** Nuances de rouge des équipes REDFOR, dans l'ordre. */
export const REDFOR_SHADES = ['#FF4D4D', '#FF8A3D', '#D9365E', '#B3202B', '#FF6FA0', '#C2410C'];

/** Tirage au sort de l'équipe BLUFOR (`random` entre 0 et 1, injecté pour les tests). */
export function drawBlufor(teamIds: readonly string[], random: number): string | null {
  if (teamIds.length === 0) return null;
  return teamIds[Math.min(teamIds.length - 1, Math.floor(random * teamIds.length))]!;
}

/**
 * Couleur de chaque équipe en replay : BLUFOR en bleu, les autres en
 * nuances de rouge ; ou les vraies couleurs d'équipe. Pur.
 */
export function replayTeamColors(teams: readonly { id: string; color: string }[], blufor: string | null, realColors: boolean): Map<string, string> {
  if (realColors) return new Map(teams.map((t) => [t.id, t.color]));
  let shade = 0;
  return new Map(teams.map((t) => [t.id, t.id === blufor ? BLUFOR_COLOR : REDFOR_SHADES[shade++ % REDFOR_SHADES.length]!]));
}

/* ---------- Photo reconstituée ---------- */

export interface ReplayFrameInput {
  meta: Pick<ReplayMeta, 'game' | 'teams' | 'units' | 'members' | 'events'>;
  tracks: ReadonlyMap<string, readonly TrackPoint[]> | Record<string, readonly TrackPoint[]>;
  t: number;
  view: ReplayView;
  /** Perks actifs à `t` (perksAt), pour les révélations de drone. */
  perks: readonly PerkActivation[];
  hiddenTeams?: ReadonlySet<string>;
  hiddenUnits?: ReadonlySet<string>;
}

/**
 * Photo « live » à l'instant `t` : les couches de la carte en direct
 * s'en servent telles quelles. Pur.
 */
export function frameAt(input: ReplayFrameInput): LiveSnapshot {
  const { meta, t, view } = input;
  const trackOf = (id: string) => (input.tracks instanceof Map ? input.tracks.get(id) : (input.tracks as Record<string, readonly TrackPoint[]>)[id]) ?? [];
  const statuses = statusesAt(meta.events, t);
  const members: LiveMember[] = [];
  for (const m of meta.members) {
    if (m.removedAt && Date.parse(m.removedAt) <= t) continue;
    if (m.teamId && input.hiddenTeams?.has(m.teamId)) continue;
    if (m.unitId && input.hiddenUnits?.has(m.unitId)) continue;
    const pos = positionAt(trackOf(m.membershipId), t);
    if (!pos || !memberVisibleTo(view, m, pos, input.perks, t)) continue;
    members.push({
      membershipId: m.membershipId,
      nickname: m.nickname,
      callsign: m.callsign,
      individualRole: m.individualRole,
      level: m.level,
      teamId: m.teamId,
      unitId: m.unitId,
      status: statuses.get(m.membershipId) ?? 'alive',
      online: t - pos.at <= REPLAY_STALE_AFTER_MS,
      position: { lon: pos.lon, lat: pos.lat, accuracy: null, heading: pos.heading, recordedAt: new Date(pos.at).toISOString() },
    });
  }
  const units: LiveUnit[] = meta.units.filter((u) => (view === null || u.teamId === view) && !input.hiddenTeams?.has(u.teamId) && !input.hiddenUnits?.has(u.id));
  return {
    gameId: meta.game.id,
    gameStatus: meta.game.status,
    serverTime: new Date(t).toISOString(),
    aggregationZoom: meta.game.aggregationZoom,
    quickMessages: [],
    view: view === null ? 'omniscient' : { teamId: view },
    teams: meta.teams,
    units,
    members,
  };
}

/* ---------- Repères de la frise ---------- */

export const REPLAY_MARKER_KINDS = ['game', 'flag', 'perk', 'zone', 'status', 'medic', 'alert'] as const;
export type ReplayMarkerKind = (typeof REPLAY_MARKER_KINDS)[number];

/** Famille d'un événement pour les repères et le filtre (§3.8), ou null s'il ne mérite pas de repère. */
export function markerKind(e: Pick<ReplayEvent, 'type' | 'isKeyEvent'>): ReplayMarkerKind | null {
  if (e.type === 'game_status') return 'game';
  if (e.type === 'flag_captured' || e.type === 'rush_captured' || e.type === 'rush_returned') return 'flag';
  if (e.type.startsWith('perk_')) return 'perk';
  if (e.type === 'zone_enter' || e.type === 'zone_exit') return 'zone';
  if (e.type === 'player_status' || e.type === 'player_removed' || e.type === 'player_left') return 'status';
  if (e.type === 'medic_draw') return 'medic';
  if (e.type === 'gps_anomaly') return 'alert';
  return e.isKeyEvent ? 'alert' : null;
}
