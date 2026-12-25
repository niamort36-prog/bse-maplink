import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  alertTargets,
  canSeeZone,
  renderZoneMessage,
  stepFence,
  triggerApplies,
  zoneForViewer,
  zoneTriggerSchema,
  type AlertTarget,
  type FenceState,
  type JournalEntry,
  type Zone,
  type ZoneInput,
  type ZonePatch,
  type ZoneStyle,
  zoneStyleWithDefaults,
  gridZoneProblem,
  type ZoneViewer,
  type ZoneVisibility,
} from '@bse/shared';
import { eventLog, games, memberships, players, teams, zones } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

export const zoneColumns = {
  id: zones.id,
  gameId: zones.gameId,
  name: zones.name,
  shape: zones.shape,
  type: zones.type,
  geometry: sql<Zone['geometry']>`ST_AsGeoJSON(${zones.geometry})::json`,
  style: zones.style,
  visibility: zones.visibility,
  triggers: zones.triggers,
  createdAt: zones.createdAt,
  updatedAt: zones.updatedAt,
};

export function toZone(r: { [K in keyof typeof zoneColumns]: unknown }): Zone {
  return {
    id: r.id as string,
    gameId: r.gameId as string,
    name: r.name as string,
    shape: r.shape as Zone['shape'],
    type: r.type as Zone['type'],
    geometry: r.geometry as Zone['geometry'],
    style: zoneStyleWithDefaults(r.style),
    visibility: r.visibility as ZoneVisibility,
    triggers: (r.triggers as unknown[]).map((t) => zoneTriggerSchema.parse(t)),
    createdAt: (r.createdAt as Date).toISOString(),
    updatedAt: (r.updatedAt as Date).toISOString(),
  };
}

/** Rooms des joueurs qui voient la zone (les orgas sont servis à part, avec les déclencheurs). */
function playerAudience(z: Zone): string[] {
  if (z.visibility.mode === 'all') return [rooms.game(z.gameId)];
  if (z.visibility.mode === 'teams') return z.visibility.teamIds.map(rooms.team);
  return [];
}

function roomOf(gameId: string, t: AlertTarget): string {
  switch (t.kind) {
    case 'orga':
      return rooms.orga(gameId);
    case 'player':
      return rooms.player(t.membershipId);
    case 'team':
      return rooms.team(t.teamId);
    case 'command':
      return rooms.command(t.teamId);
  }
}

const CACHE_MS = 5_000;

interface MemberInfo {
  teamId: string | null;
  level: number;
  name: string;
  teamName: string;
  at: number;
}

/**
 * Zones (§3.3) et géofences. Le calcul entrée/sortie se fait ici, côté
 * serveur, avec PostGIS, à chaque position acceptée d'un membre.
 */
export class ZoneService {
  /** État de chaque géofence, par membre et déclencheur (anti-rebond). */
  private fences = new Map<string, FenceState>();
  private lastFired = new Map<string, number>();
  private armed = new Map<string, { zones: Zone[]; teamIds: string[]; timezone: string; at: number }>();
  private members = new Map<string, MemberInfo>();

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  async list(gameId: string, viewer: ZoneViewer): Promise<Zone[]> {
    const rows = await this.db.select(zoneColumns).from(zones).where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt))).orderBy(zones.createdAt);
    return rows.map(toZone).filter((z) => canSeeZone(viewer, z.visibility)).map((z) => zoneForViewer(z, viewer));
  }

  private async find(gameId: string, id: string): Promise<Zone> {
    const [row] = await this.db.select(zoneColumns).from(zones).where(and(eq(zones.id, id), eq(zones.gameId, gameId), isNull(zones.deletedAt)));
    if (!row) throw notFound('Zone introuvable.');
    return toZone(row);
  }

  private async checkTeams(gameId: string, z: { visibility: ZoneVisibility; triggers: Zone['triggers'] }) {
    const ids = new Set([...z.visibility.teamIds, ...z.triggers.flatMap((t) => t.who.teamIds)]);
    if (ids.size === 0) return;
    const found = await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId));
    const known = new Set(found.map((t) => t.id));
    if ([...ids].some((id) => !known.has(id))) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
  }

  private broadcast(before: Zone | null, after: Zone | null) {
    const gameId = (after ?? before)!.gameId;
    const orga = rooms.orga(gameId);
    const now = after ? playerAudience(after) : [];
    if (before) {
      const lost = playerAudience(before);
      if (lost.length) this.app.io.to(lost).except([orga, ...now]).emit('zone:removed', { id: before.id });
    }
    if (after) {
      this.app.io.to(orga).emit('zone:upserted', after);
      if (now.length) this.app.io.to(now).except(orga).emit('zone:upserted', zoneForViewer(after, { kind: 'member', teamId: null }));
    } else {
      this.app.io.to(orga).emit('zone:removed', { id: before!.id });
    }
    this.armed.delete(gameId);
  }

  async create(gameId: string, input: Required<Pick<ZoneInput, 'name' | 'shape' | 'geometry'>> & Omit<Zone, 'id' | 'gameId' | 'createdAt' | 'updatedAt' | 'name' | 'shape' | 'geometry'>): Promise<Zone> {
    await this.checkTeams(gameId, input);
    const [row] = await this.db
      .insert(zones)
      .values({
        gameId,
        name: input.name,
        shape: input.shape,
        type: input.type,
        geometry: input.geometry,
        style: input.style as Record<string, unknown>,
        visibility: input.visibility as Record<string, unknown>,
        triggers: input.triggers as Array<Record<string, unknown>>,
      })
      .returning({ id: zones.id });
    const zone = await this.find(gameId, row!.id);
    await logEvent(this.app, { gameId, type: 'zone_created', payload: { zone } });
    this.broadcast(null, zone);
    return zone;
  }

  async update(gameId: string, id: string, patch: ZonePatch): Promise<Zone> {
    const before = await this.find(gameId, id);
    const style = { ...before.style, ...(patch.style ?? {}) };
    const triggers = patch.triggers ?? before.triggers;
    const visibility = patch.visibility ?? before.visibility;
    if (patch.geometry && patch.geometry.type !== before.geometry.type) throw new HttpError(400, 'VALIDATION', 'Géométrie incompatible avec la forme.');
    if (before.shape === 'circle' && !(Number(style.radius) > 0)) throw new HttpError(400, 'VALIDATION', 'Un cercle a besoin d\'un rayon.');
    if (before.shape === 'line' && triggers.length > 0) throw new HttpError(400, 'VALIDATION', 'Une ligne n\'a ni intérieur ni déclencheur.');
    const gridError = gridZoneProblem({ type: patch.type ?? before.type, shape: before.shape, geometry: patch.geometry ?? before.geometry, style, triggers });
    if (gridError) throw new HttpError(400, 'VALIDATION', gridError);
    await this.checkTeams(gameId, { visibility, triggers });
    await this.db
      .update(zones)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.type !== undefined ? { type: patch.type } : {}),
        ...(patch.geometry ? { geometry: patch.geometry } : {}),
        style,
        visibility: visibility as Record<string, unknown>,
        triggers: triggers as Array<Record<string, unknown>>,
        updatedAt: new Date(),
      })
      .where(eq(zones.id, id));
    const after = await this.find(gameId, id);
    await logEvent(this.app, { gameId, type: 'zone_updated', payload: { zone: after } });
    this.broadcast(before, after);
    return after;
  }

  async remove(gameId: string, id: string): Promise<void> {
    const before = await this.find(gameId, id);
    await this.db.update(zones).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(zones.id, id));
    await logEvent(this.app, { gameId, type: 'zone_deleted', payload: { zoneId: id, name: before.name } });
    this.broadcast(before, null);
  }

  /** Journal (§3.7), du plus récent au plus ancien. */
  async journal(gameId: string, opts: { before?: Date; limit: number }): Promise<JournalEntry[]> {
    const rows = await this.db
      .select()
      .from(eventLog)
      .where(and(eq(eventLog.gameId, gameId), opts.before ? lt(eventLog.occurredAt, opts.before) : undefined))
      .orderBy(desc(eventLog.occurredAt))
      .limit(opts.limit);
    return rows.map((r) => ({ id: r.id, type: r.type, payload: r.payload, occurredAt: r.occurredAt.toISOString(), isKeyEvent: r.isKeyEvent }));
  }

  /* ---------- Géofences ---------- */

  /** Zones avec déclencheurs de la partie, en cache court (invalidé à chaque modification). */
  private async armedZones(gameId: string) {
    const cached = this.armed.get(gameId);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached;
    const list = (await this.db.select(zoneColumns).from(zones).where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt), sql`jsonb_array_length(${zones.triggers}) > 0`))).map(toZone);
    const teamRows = await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId));
    const [game] = await this.db.select({ timezone: games.timezone }).from(games).where(eq(games.id, gameId));
    const entry = { zones: list, teamIds: teamRows.map((t) => t.id), timezone: game?.timezone ?? 'Europe/Paris', at: Date.now() };
    this.armed.set(gameId, entry);
    return entry;
  }

  private async member(membershipId: string): Promise<MemberInfo | null> {
    const cached = this.members.get(membershipId);
    if (cached && Date.now() - cached.at < 30_000) return cached;
    const [row] = await this.db
      .select({ teamId: memberships.teamId, level: memberships.level, name: sql<string>`coalesce(${players.callsign}, ${players.nickname})`, teamName: teams.name })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .leftJoin(teams, eq(teams.id, memberships.teamId))
      .where(eq(memberships.id, membershipId));
    if (!row) return null;
    const info = { teamId: row.teamId, level: row.level, name: row.name, teamName: row.teamName ?? '—', at: Date.now() };
    this.members.set(membershipId, info);
    return info;
  }

  /** Un changement de grade ou d'équipe doit être vu tout de suite par les déclencheurs. */
  forgetMember(membershipId: string): void {
    this.members.delete(membershipId);
  }

  /**
   * Évalue les géofences pour une position acceptée (§3.3), seulement quand
   * la partie est en cours. PostGIS dit dans quelles zones est le point ;
   * l'anti-rebond et le cooldown sont tenus en mémoire.
   */
  async evaluate(gameId: string, membershipId: string, lon: number, lat: number, now = Date.now()): Promise<void> {
    const armed = await this.armedZones(gameId);
    if (armed.zones.length === 0) return;
    const point = sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)`;
    const insideRows = await this.db
      .select({ id: zones.id })
      .from(zones)
      .where(
        and(
          eq(zones.gameId, gameId),
          isNull(zones.deletedAt),
          sql`jsonb_array_length(${zones.triggers}) > 0`,
          sql`case when ${zones.shape} = 'circle'
                then ST_DWithin(${zones.geometry}::geography, ${point}::geography, (${zones.style}->>'radius')::float8)
                else ST_Covers(${zones.geometry}, ${point}) end`,
        ),
      );
    const inside = new Set(insideRows.map((r) => r.id));
    let info: MemberInfo | null | undefined;
    for (const zone of armed.zones) {
      for (const trigger of zone.triggers) {
        const key = `${membershipId}:${zone.id}:${trigger.id}`;
        const { state, event } = stepFence(this.fences.get(key), inside.has(zone.id), now, trigger.dwellSeconds * 1000);
        this.fences.set(key, state);
        if (event !== trigger.on) continue;
        info ??= await this.member(membershipId);
        if (!info || !triggerApplies(trigger, info)) continue;
        const last = this.lastFired.get(key);
        if (last !== undefined && now - last < trigger.cooldownSeconds * 1000) continue;
        this.lastFired.set(key, now);
        await this.fire(gameId, zone, trigger, event, membershipId, info, armed, now);
      }
    }
  }

  private async fire(
    gameId: string,
    zone: Zone,
    trigger: Zone['triggers'][number],
    event: 'enter' | 'exit',
    membershipId: string,
    info: MemberInfo,
    armed: { teamIds: string[]; timezone: string },
    now: number,
  ) {
    const at = new Date(now);
    const heure = at.toLocaleTimeString('fr-FR', { timeZone: armed.timezone, hour: '2-digit', minute: '2-digit' });
    const message = renderZoneMessage(trigger.message, { joueur: info.name, equipe: info.teamName, zone: zone.name, heure });
    const targets = alertTargets(trigger, { membershipId, teamId: info.teamId }, armed.teamIds);
    const roomList = [...new Set(targets.map((t) => roomOf(gameId, t)))];
    if (roomList.length) {
      const alert = { zoneId: zone.id, zoneName: zone.name, event, message, at: at.toISOString() };
      const orga = rooms.orga(gameId);
      this.app.push.send(gameId, roomList, { title: zone.style.hideName ? 'Alerte de zone' : zone.name, body: message, tag: `zone-${zone.id}` });
      if (!zone.style.hideName) this.app.io.to(roomList).emit('zone:alert', alert);
      else {
        // Nom caché aux joueurs : l'orga le garde, les joueurs reçoivent l'alerte sans lui.
        if (roomList.includes(orga)) this.app.io.to(orga).emit('zone:alert', alert);
        const others = roomList.filter((r) => r !== orga);
        if (others.length) this.app.io.to(others).except(orga).emit('zone:alert', { ...alert, zoneName: '' });
      }
    }
    await logEvent(this.app, {
      gameId,
      type: event === 'enter' ? 'zone_enter' : 'zone_exit',
      payload: { zoneId: zone.id, zoneName: zone.name, triggerId: trigger.id, membershipId, name: info.name, teamId: info.teamId, message },
      visibleToTeamIds: null,
      occurredAt: at,
      isKeyEvent: true,
    });
  }
}
