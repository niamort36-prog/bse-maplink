import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Flag, Game, ReplayFlagVersion, MapObject, ReplayChunk, ReplayEvent, ReplayMember, ReplayMeta, ReplayObjectVersion, ReplayTrim, ReplayZoneVersion, TrackPoint, Zone } from '@bse/shared';
import { REPLAY_FILE_FORMAT, canTrimReplay, objectStyleWithDefaults, REPLAY_HIDE_AFTER_MS, zoneStyleWithDefaults } from '@bse/shared';

const withObjectDefaults = (o: MapObject): MapObject => ({ ...o, style: objectStyleWithDefaults(o.style) });
import { eventLog, games, mapObjectHistory, memberships, perkActivations, players, positionHistory, zones } from '../db/schema.js';
import { buildSnapshot } from '../live/snapshot.js';
import { loadGame } from '../access/games.js';
import type { FormerPlayer } from '../auth/sessions.js';
import { conflict } from '../errors.js';
import { chatActorOf, replayForPlayer } from './player-view.js';
import { toActivation } from '../perks/service.js';
import { toZone, zoneColumns } from '../zones/service.js';

/**
 * Replay (§3.8) : tout l'historique d'une partie, vu par l'orga. Les
 * métadonnées (objets, zones, perks, journal, chat) partent d'un coup ; les
 * positions, volumineuses, par tranches de temps.
 */
/** Versions des drapeaux (D71), lues dans le journal : chaque pose, modification et prise y garde le drapeau entier. */
export function flagVersions(events: readonly ReplayEvent[]): ReplayFlagVersion[] {
  const out: ReplayFlagVersion[] = [];
  for (const e of events) {
    const p = e.payload as { flagId?: string; flag?: Flag };
    if (!p.flagId) continue;
    if (e.type === 'flag_deleted') out.push({ flagId: p.flagId, at: e.occurredAt, flag: null });
    else if ((e.type === 'flag_created' || e.type === 'flag_updated' || e.type === 'flag_captured') && p.flag) out.push({ flagId: p.flagId, at: e.occurredAt, flag: p.flag });
  }
  return out;
}

/** Messages gardés dans un replay : largement une partie de 72 h. */
const MESSAGES_MAX = 20_000;

export class ReplayService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  /** Découpe de l'orga (D124) : l'enregistrement reste entier, seules les bornes du replay changent. Null : tout garder. */
  async setTrim(gameId: string, trim: ReplayTrim | null): Promise<void> {
    await this.db
      .update(games)
      .set({ settings: sql`${games.settings} || ${JSON.stringify({ replayTrim: trim })}::jsonb` as unknown as Record<string, unknown> })
      .where(eq(games.id, gameId));
  }

  private async trimOf(game: Game): Promise<ReplayTrim | null> {
    if (!canTrimReplay(game.status)) return null;
    const [row] = await this.db.select({ settings: games.settings }).from(games).where(eq(games.id, game.id));
    return (row?.settings.replayTrim as ReplayTrim | null | undefined) ?? null;
  }

  /** `full` : tout l'enregistrement, sans la découpe de l'orga. */
  async meta(game: Game, full = false): Promise<ReplayMeta> {
    const gameId = game.id;
    const snapshot = await buildSnapshot(this.db, this.app.live.presence, gameId, { kind: 'orga' });

    const memberRows = await this.db
      .select({
        membershipId: memberships.id,
        nickname: players.nickname,
        callsign: players.callsign,
        individualRole: players.individualRole,
        level: memberships.level,
        teamId: memberships.teamId,
        unitId: memberships.unitId,
        removedAt: memberships.removedAt,
      })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(eq(memberships.gameId, gameId))
      .orderBy(asc(memberships.level));
    const members: ReplayMember[] = memberRows.map((r) => ({
      ...r,
      individualRole: r.individualRole as ReplayMember['individualRole'],
      removedAt: r.removedAt?.toISOString() ?? null,
    }));

    const events: ReplayEvent[] = (await this.db.select().from(eventLog).where(eq(eventLog.gameId, gameId)).orderBy(asc(eventLog.occurredAt))).map((e) => ({
      id: e.id,
      type: e.type,
      payload: e.payload,
      occurredAt: e.occurredAt.toISOString(),
      isKeyEvent: e.isKeyEvent,
      visibleToTeamIds: e.visibleToTeamIds,
    }));

    const objects: ReplayObjectVersion[] = (
      await this.db.select().from(mapObjectHistory).where(eq(mapObjectHistory.gameId, gameId)).orderBy(asc(mapObjectHistory.at))
    ).map((h) => ({ objectId: h.objectId, action: h.action as ReplayObjectVersion['action'], at: h.at.toISOString(), object: withObjectDefaults(h.snapshot as unknown as MapObject) }));

    const perks = (await this.db.select().from(perkActivations).where(eq(perkActivations.gameId, gameId)).orderBy(asc(perkActivations.createdAt))).map((r) => toActivation(r, true));
    const messages = await this.app.chat.list(gameId, { kind: 'orga' }, MESSAGES_MAX);

    // Bornes : du premier au dernier enregistrement (positions, journal, objets).
    const [span] = await this.db.execute<{ from: string | null; to: string | null }>(sql`
      select min(t) as "from", max(t) as "to" from (
        select min(recorded_at) as t from position_history where game_id = ${gameId}
        union all select max(recorded_at) from position_history where game_id = ${gameId}
        union all select min(occurred_at) from event_log where game_id = ${gameId}
        union all select max(occurred_at) from event_log where game_id = ${gameId}
        union all select min(at) from map_object_history where game_id = ${gameId}
        union all select max(at) from map_object_history where game_id = ${gameId}
      ) s`);
    const now = new Date().toISOString();
    const iso = (v: string | Date | null | undefined) => (v ? new Date(v).toISOString() : null);

    // Un perk encore en cours à la fin des enregistrements prolonge le replay jusqu'à sa fin (pas au-delà de maintenant).
    let to = iso(span?.to) ?? game.endsAt ?? now;
    for (const p of perks) {
      const end = Math.min(Date.parse(p.cancelledAt ?? p.endsAt), Date.parse(p.endsAt), Date.now());
      if (end > Date.parse(to)) to = new Date(end).toISOString();
    }
    let from = iso(span?.from) ?? game.startsAt ?? now;

    const trim = await this.trimOf(game);
    if (trim && !full && Date.parse(trim.from) < Date.parse(to) && Date.parse(trim.to) > Date.parse(from)) {
      from = new Date(Math.max(Date.parse(from), Date.parse(trim.from))).toISOString();
      to = new Date(Math.min(Date.parse(to), Date.parse(trim.to))).toISOString();
    }
    const inSpan = (at: string) => Date.parse(at) >= Date.parse(from) && Date.parse(at) <= Date.parse(to);

    return {
      game: { id: game.id, name: game.name, status: game.status, bounds: game.bounds, defaultBasemap: game.defaultBasemap, aggregationZoom: snapshot.aggregationZoom },
      from,
      to,
      trim,
      teams: snapshot.teams,
      units: snapshot.units,
      members,
      // Ce qui précède le début reste : c'est lui qui donne l'état de la carte à cet instant.
      events: events.filter((e) => Date.parse(e.occurredAt) <= Date.parse(to)),
      objects,
      zones: await this.zoneVersions(gameId, events),
      perks,
      flags: flagVersions(events),
      rush: game.modes.includes('rush') && game.rushRules.attackerTeamId ? { rules: game.rushRules } : null,
      br: game.modes.includes('br') ? await this.app.br.replayBase(gameId) : null,
      overlays: await this.app.overlays.list(gameId, { orga: true }),
      flagFront: game.modes.includes('flags') && game.flagRules.frontLine,
      flagFrontZone: { frontZoneId: game.flagRules.frontZoneId, frontFill: game.flagRules.frontFill },
      messages: messages.filter((m) => inSpan(m.createdAt)),
    };
  }

  /** Partie terminée d'un joueur (D128) ; avant la fin, son replay montrerait où sont les autres. */
  private async overGame(p: FormerPlayer): Promise<Game> {
    const game = await loadGame(this.db, p.gameId);
    if (!canTrimReplay(game.status)) throw conflict('Le replay s\'ouvre une fois la partie terminée.');
    return game;
  }

  /** Replay vu par un joueur (D128) : toutes les équipes, sans rien de l'orga, ses messages seulement. */
  async playerMeta(p: FormerPlayer): Promise<ReplayMeta> {
    const meta = await this.meta(await this.overGame(p));
    const until = Math.min(Date.parse(meta.to), p.removedAt?.getTime() ?? Infinity);
    const messages = (await this.app.chat.list(p.gameId, chatActorOf(p), MESSAGES_MAX)).filter((m) => Date.parse(m.createdAt) >= Date.parse(meta.from) && Date.parse(m.createdAt) <= until);
    return replayForPlayer(meta, p, messages);
  }

  /** Positions d'une tranche pour un joueur : toutes les équipes, dans la découpe de l'orga. */
  async playerChunk(p: FormerPlayer, from: Date, to: Date): Promise<ReplayChunk> {
    const game = await this.overGame(p);
    const trim = await this.trimOf(game);
    const a = trim ? new Date(Math.max(from.getTime(), Date.parse(trim.from))) : from;
    const b = trim ? new Date(Math.min(to.getTime(), Date.parse(trim.to) + 1)) : to;
    return b > a ? this.chunk(game.id, a, b) : { from: from.toISOString(), to: to.toISOString(), tracks: {} };
  }

  /** Fichier de replay, écrit joueur par joueur : une partie de 72 h ne tient pas d'un bloc en mémoire (D124). */
  async *file(meta: ReplayMeta): AsyncGenerator<string> {
    const from = new Date(meta.from);
    const to = new Date(Date.parse(meta.to) + 1);
    yield `${JSON.stringify({ format: REPLAY_FILE_FORMAT, version: 1, exportedAt: new Date().toISOString(), meta }).slice(0, -1)},"tracks":{`;
    let first = true;
    for (const m of meta.members) {
      const track = (await this.chunk(meta.game.id, from, to, m.membershipId)).tracks[m.membershipId];
      if (!track) continue;
      yield `${first ? '' : ','}${JSON.stringify(m.membershipId)}:${JSON.stringify(track)}`;
      first = false;
    }
    yield '}}';
  }

  /**
   * Versions des zones : le journal garde chaque création, modification et
   * suppression avec la zone entière. Une zone sans trace au journal (créée
   * avant qu'il n'existe) apparaît à sa création.
   */
  private async zoneVersions(gameId: string, events: readonly ReplayEvent[]): Promise<ReplayZoneVersion[]> {
    const versions: ReplayZoneVersion[] = [];
    const seen = new Set<string>();
    for (const e of events) {
      if (e.type === 'zone_created' || e.type === 'zone_updated') {
        const raw = e.payload.zone as Zone;
        const zone = { ...raw, style: zoneStyleWithDefaults(raw.style) };
        seen.add(zone.id);
        versions.push({ zoneId: zone.id, at: e.occurredAt, zone });
      } else if (e.type === 'zone_deleted') {
        const zoneId = String(e.payload.zoneId);
        seen.add(zoneId);
        versions.push({ zoneId, at: e.occurredAt, zone: null });
      }
    }
    const rows = await this.db.select({ ...zoneColumns, deletedAt: zones.deletedAt }).from(zones).where(eq(zones.gameId, gameId));
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      const zone = toZone(r);
      versions.push({ zoneId: zone.id, at: zone.createdAt, zone });
      if (r.deletedAt) versions.push({ zoneId: zone.id, at: r.deletedAt.toISOString(), zone: null });
    }
    return versions.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }

  /**
   * Positions de [from, to[, plus pour chaque joueur son dernier point
   * d'avant (s'il est assez récent) : la lecture interpole dès le début de
   * la tranche.
   */
  async chunk(gameId: string, from: Date, to: Date, membershipId?: string): Promise<ReplayChunk> {
    const rows = await this.db
      .select({ m: positionHistory.membershipId, t: positionHistory.recordedAt, lon: positionHistory.lon, lat: positionHistory.lat, h: positionHistory.heading })
      .from(positionHistory)
      .where(and(eq(positionHistory.gameId, gameId), membershipId ? eq(positionHistory.membershipId, membershipId) : undefined, gte(positionHistory.recordedAt, from), lt(positionHistory.recordedAt, to)))
      .orderBy(asc(positionHistory.membershipId), asc(positionHistory.recordedAt));
    const anchors = await this.db.execute<{ m: string; t: string; lon: number; lat: number; h: number | null }>(sql`
      select distinct on (membership_id) membership_id as m, recorded_at as t, lon, lat, heading as h
      from position_history
      where game_id = ${gameId} ${membershipId ? sql`and membership_id = ${membershipId}` : sql``} and recorded_at < ${from.toISOString()} and recorded_at >= ${new Date(from.getTime() - REPLAY_HIDE_AFTER_MS).toISOString()}
      order by membership_id, recorded_at desc`);
    const tracks: Record<string, TrackPoint[]> = {};
    const push = (m: string, t: Date | string, lon: number, lat: number, h: number | null) =>
      (tracks[m] ??= []).push([new Date(t).getTime(), round(lon), round(lat), h === null ? null : Math.round(h)]);
    for (const a of anchors) push(a.m, a.t, Number(a.lon), Number(a.lat), a.h === null ? null : Number(a.h));
    for (const r of rows) push(r.m, r.t, r.lon, r.lat, r.h);
    return { from: from.toISOString(), to: to.toISOString(), tracks };
  }
}

/** 7 décimales ≈ 1 cm : inutile d'envoyer plus. */
const round = (v: number) => Math.round(v * 1e7) / 1e7;
