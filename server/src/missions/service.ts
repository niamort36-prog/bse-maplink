import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  missionRecipients as recipientsOf,
  type ChatActor,
  type Mission,
  type MissionAssign,
  type MissionInput,
  type MissionResolve,
} from '@bse/shared';
import { memberships, missionRecipients, missions, players, teams, units } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { loadUnits } from '../objects/service.js';

type Row = typeof missions.$inferSelect;
const nameOf = sql<string>`coalesce(${players.callsign}, ${players.nickname})`;

/**
 * Missions (D94). Seul l'orga les écrit. Un joueur ne reçoit une mission, même dans
 * les trames, qu'une fois attribuée et s'il en est destinataire (figé à l'attribution).
 */
export class MissionService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private async load(where: ReturnType<typeof eq>): Promise<Mission[]> {
    const rows = await this.db.select().from(missions).where(where).orderBy(asc(missions.createdAt));
    if (!rows.length) return [];
    const recips = await this.db
      .select({ missionId: missionRecipients.missionId, membershipId: missionRecipients.membershipId, ackAt: missionRecipients.ackAt, name: nameOf })
      .from(missionRecipients)
      .innerJoin(memberships, eq(memberships.id, missionRecipients.membershipId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(inArray(missionRecipients.missionId, rows.map((r) => r.id)));
    return rows.map((r) => this.toMission(r, recips.filter((x) => x.missionId === r.id)));
  }

  private toMission(r: Row, recips: Array<{ membershipId: string; name: string; ackAt: Date | null }>): Mission {
    return {
      id: r.id,
      gameId: r.gameId,
      title: r.title,
      description: r.description,
      objectives: r.objectives,
      photoIds: r.photoIds,
      position: r.lon !== null && r.lat !== null ? [r.lon, r.lat] : null,
      status: r.status as Mission['status'],
      target: (r.target as Mission['target']) ?? null,
      teamId: r.teamId,
      unitId: r.unitId,
      membershipId: r.membershipId,
      targetName: r.targetName,
      recipients: recips.map((x) => ({ membershipId: x.membershipId, name: x.name, ackAt: x.ackAt?.toISOString() ?? null })),
      assignedAt: r.assignedAt?.toISOString() ?? null,
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
      scoreDelta: r.scoreDelta,
      commandDelta: r.commandDelta,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async get(gameId: string, id: string): Promise<Mission> {
    const [m] = await this.load(eq(missions.id, id));
    if (!m || m.gameId !== gameId) throw notFound('Mission introuvable.');
    return m;
  }

  /** Orga (et Marshall) : toutes ; joueur : celles qu'il a reçues. */
  async list(gameId: string, actor: ChatActor): Promise<Mission[]> {
    const all = await this.load(eq(missions.gameId, gameId));
    if (actor.kind === 'orga') return all;
    return all.filter((m) => m.status !== 'draft' && m.recipients.some((r) => r.membershipId === actor.membershipId));
  }

  /** Une photo de mission : visible de qui voit la mission. */
  async canSeePhoto(gameId: string, photoId: string, actor: ChatActor): Promise<boolean> {
    if (actor.kind === 'orga') return true;
    const list = await this.list(gameId, actor);
    return list.some((m) => m.photoIds.includes(photoId));
  }

  /** À l'orga toujours ; aux destinataires dès l'attribution. Un retrait de destinataire part aussi. */
  private emit(m: Mission, removedFrom: string[] = []) {
    this.app.io.to(rooms.orga(m.gameId)).emit('mission:upserted', m);
    if (m.status !== 'draft' && m.recipients.length) {
      this.app.io.to(m.recipients.map((r) => rooms.player(r.membershipId))).except(rooms.orga(m.gameId)).emit('mission:upserted', m);
    }
    if (removedFrom.length) this.app.io.to(removedFrom.map((id) => rooms.player(id))).emit('mission:removed', { id: m.id });
  }

  async create(gameId: string, input: MissionInput & Required<Pick<MissionInput, 'title'>>): Promise<Mission> {
    const [row] = await this.db
      .insert(missions)
      .values({
        gameId,
        title: input.title,
        description: input.description ?? '',
        objectives: input.objectives ?? [],
        photoIds: input.photoIds ?? [],
        lon: input.position?.[0] ?? null,
        lat: input.position?.[1] ?? null,
      })
      .returning({ id: missions.id });
    const m = await this.get(gameId, row!.id);
    this.emit(m);
    return m;
  }

  async update(gameId: string, id: string, input: MissionInput): Promise<Mission> {
    await this.get(gameId, id);
    await this.db
      .update(missions)
      .set({
        title: input.title,
        description: input.description ?? '',
        objectives: input.objectives ?? [],
        photoIds: input.photoIds ?? [],
        lon: input.position?.[0] ?? null,
        lat: input.position?.[1] ?? null,
        updatedAt: new Date(),
      })
      .where(eq(missions.id, id));
    const m = await this.get(gameId, id);
    this.emit(m);
    return m;
  }

  async remove(gameId: string, id: string): Promise<void> {
    const m = await this.get(gameId, id);
    await this.db.delete(missions).where(eq(missions.id, id));
    this.app.io.to([rooms.orga(gameId), ...m.recipients.map((r) => rooms.player(r.membershipId))]).emit('mission:removed', { id });
  }

  /** Attribuer (ou réattribuer) : destinataires figés, accusés remis à zéro. */
  async assign(gameId: string, id: string, a: MissionAssign & { unitId: string | null; membershipId: string | null }): Promise<Mission> {
    const before = await this.get(gameId, id);
    if (before.status === 'success' || before.status === 'failure') throw new HttpError(409, 'CONFLICT', 'Mission déjà jugée.');
    const [team] = await this.db.select({ id: teams.id, name: teams.name }).from(teams).where(and(eq(teams.id, a.teamId), eq(teams.gameId, gameId)));
    if (!team) throw notFound('Équipe introuvable.');
    const unitList = await loadUnits(this.db, gameId);
    const members = await this.db
      .select({ id: memberships.id, teamId: memberships.teamId, unitId: memberships.unitId, level: memberships.level, name: nameOf })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt), eq(memberships.marshal, false)));
    let targetName = team.name;
    if (a.target === 'unit') {
      const [u] = await this.db.select({ name: units.name, teamId: units.teamId }).from(units).where(and(eq(units.id, a.unitId!), eq(units.gameId, gameId)));
      if (!u || u.teamId !== team.id) throw notFound('Unité introuvable dans cette équipe.');
      targetName = u.name;
    }
    if (a.target === 'member') {
      const m = members.find((x) => x.id === a.membershipId);
      if (!m || m.teamId !== team.id) throw notFound('Joueur introuvable dans cette équipe.');
      targetName = m.name;
    }
    const ids = recipientsOf({ target: a.target, teamId: team.id, unitId: a.unitId, membershipId: a.membershipId }, members, unitList);
    if (!ids.length) throw new HttpError(400, 'VALIDATION', 'Personne ne recevrait cette mission.');
    await this.db.transaction(async (tx) => {
      await tx.delete(missionRecipients).where(eq(missionRecipients.missionId, id));
      await tx.insert(missionRecipients).values(ids.map((membershipId) => ({ missionId: id, membershipId })));
      await tx
        .update(missions)
        .set({
          status: 'assigned',
          target: a.target,
          teamId: team.id,
          unitId: a.target === 'unit' ? a.unitId : null,
          membershipId: a.target === 'member' ? a.membershipId : null,
          targetName,
          assignedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(missions.id, id));
    });
    const m = await this.get(gameId, id);
    const dropped = before.recipients.map((r) => r.membershipId).filter((x) => !ids.includes(x));
    this.emit(m, dropped);
    await logEvent(this.app, {
      gameId,
      type: 'mission_assigned',
      payload: { missionId: id, title: m.title, target: m.target, teamId: team.id, targetName },
      visibleToTeamIds: [team.id],
      isKeyEvent: true,
    });
    return m;
  }

  async ack(gameId: string, id: string, membershipId: string): Promise<Mission> {
    const m = await this.get(gameId, id);
    if (m.status === 'draft' || !m.recipients.some((r) => r.membershipId === membershipId)) throw notFound('Mission introuvable.');
    await this.db
      .update(missionRecipients)
      .set({ ackAt: new Date() })
      .where(and(eq(missionRecipients.missionId, id), eq(missionRecipients.membershipId, membershipId), isNull(missionRecipients.ackAt)));
    const next = await this.get(gameId, id);
    this.emit(next);
    return next;
  }

  /** Verdict de l'orga : la mission se décroche du chat ; points éventuels à l'équipe. */
  async resolve(gameId: string, id: string, r: MissionResolve & { scoreDelta: number; commandDelta: number }): Promise<Mission> {
    const m = await this.get(gameId, id);
    if (m.status !== 'assigned' || !m.teamId) throw new HttpError(409, 'CONFLICT', 'Mission pas attribuée, ou déjà jugée.');
    await this.db
      .update(missions)
      .set({ status: r.result, resolvedAt: new Date(), scoreDelta: r.scoreDelta, commandDelta: r.commandDelta, updatedAt: new Date() })
      .where(eq(missions.id, id));
    const verdict = r.result === 'success' ? 'réussie' : 'échouée';
    if (r.scoreDelta) await this.app.scores.adjust(gameId, { teamId: m.teamId, delta: r.scoreDelta, reason: `Mission « ${m.title} » ${verdict}`.slice(0, 120) }, 'Orga');
    if (r.commandDelta) await this.app.command.adjust(gameId, m.teamId, r.commandDelta, `Mission « ${m.title} » ${verdict}`);
    const next = await this.get(gameId, id);
    this.emit(next);
    await logEvent(this.app, {
      gameId,
      type: 'mission_resolved',
      payload: { missionId: id, title: m.title, result: r.result, teamId: m.teamId, targetName: m.targetName, scoreDelta: r.scoreDelta, commandDelta: r.commandDelta },
      visibleToTeamIds: [m.teamId],
      isKeyEvent: true,
    });
    return next;
  }
}
