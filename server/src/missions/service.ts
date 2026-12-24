import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, asc, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import {
  cleanText,
  currentPhase,
  missionForPlayer,
  missionRecipients as recipientsOf,
  type ChatActor,
  STALE_AFTER_MS,
  type GameStatus,
  type Mission,
  type MissionAlertKind,
  type MissionAssign,
  type MissionInput,
  type MissionLaunch,
  type MissionPhase,
  type MissionReportInput,
  type MissionResolve,
  type Zone,
} from '@bse/shared';
import { flags, games, memberships, missionRecipients, missions, players, positions, teams, units, zones } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { loadUnits } from '../objects/service.js';
import { toZone, zoneColumns } from '../zones/service.js';

type Row = typeof missions.$inferSelect;
type Recipient = { membershipId: string; name: string; ackAt: Date | null; level: number; removedAt: Date | null };
type Target = MissionAssign & { unitId: string | null; membershipId: string | null };
/** Corps validé par la route : les valeurs par défaut du schéma sont remplies. */
type Input = MissionInput;
const TICK_MS = 1_000;
const nameOf = sql<string>`coalesce(${players.callsign}, ${players.nickname})`;

/**
 * Missions (D94). Seul l'orga les écrit. Un joueur ne reçoit une mission, même dans
 * les trames, qu'une fois attribuée et s'il en est destinataire (figé à l'attribution).
 */
export class MissionService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly app: FastifyInstance) {}

  /** Départs automatiques et durées limitées (D120). */
  start() {
    this.timer ??= setInterval(() => void this.tick().catch((err: unknown) => this.app.log.error(err)), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private get db() {
    return this.app.db;
  }

  private async load(where: ReturnType<typeof eq>): Promise<Mission[]> {
    const rows = await this.db.select().from(missions).where(where).orderBy(asc(missions.createdAt));
    if (!rows.length) return [];
    const recips = await this.db
      .select({ missionId: missionRecipients.missionId, membershipId: missionRecipients.membershipId, ackAt: missionRecipients.ackAt, name: nameOf, level: memberships.level, removedAt: memberships.removedAt })
      .from(missionRecipients)
      .innerJoin(memberships, eq(memberships.id, missionRecipients.membershipId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(inArray(missionRecipients.missionId, rows.map((r) => r.id)));
    const zoneIds = rows.flatMap((r) => r.zoneId ?? []);
    const areas = zoneIds.length ? (await this.db.select(zoneColumns).from(zones).where(and(inArray(zones.id, zoneIds), isNull(zones.deletedAt)))).map(toZone) : [];
    return rows.map((r) => this.toMission(r, recips.filter((x) => x.missionId === r.id), areas.find((z) => z.id === r.zoneId) ?? null));
  }

  private toMission(r: Row, recips: Recipient[], area: Zone | null): Mission {
    const active = recips.filter((x) => !x.removedAt);
    const top = Math.min(...active.map((x) => x.level));
    return {
      id: r.id,
      gameId: r.gameId,
      title: r.title,
      description: r.description,
      objectives: r.phases.map((p) => p.text),
      phases: r.phases,
      progressive: r.progressive,
      photoIds: r.photoIds,
      position: r.lon !== null && r.lat !== null ? [r.lon, r.lat] : null,
      icons: r.icons,
      zoneId: area?.id ?? null,
      area: area && { ...area, triggers: [] },
      durationMin: r.durationMin,
      failOnTimeout: r.failOnTimeout,
      dueAt: r.dueAt?.toISOString() ?? null,
      remainingMs: r.remainingMs,
      rewardScore: r.rewardScore,
      rewardCommand: r.rewardCommand,
      launch: r.launch,
      leaderIds: active.filter((x) => x.level === top).map((x) => x.membershipId),
      report: r.report,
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
    return all.filter((m) => m.status !== 'draft' && m.recipients.some((r) => r.membershipId === actor.membershipId)).map(missionForPlayer);
  }

  /** Une photo de mission : visible de qui voit la mission. */
  async canSeePhoto(gameId: string, photoId: string, actor: ChatActor): Promise<boolean> {
    if (actor.kind === 'orga') return true;
    const list = await this.list(gameId, actor);
    return list.some((m) => m.photoIds.includes(photoId) || m.phases.some((p) => p.photoIds.includes(photoId)));
  }

  /** À l'orga toujours ; aux destinataires dès l'attribution. Un retrait de destinataire part aussi. */
  private emit(m: Mission, removedFrom: string[] = []) {
    this.app.io.to(rooms.orga(m.gameId)).emit('mission:upserted', m);
    if (m.status !== 'draft' && m.recipients.length) {
      this.app.io.to(m.recipients.map((r) => rooms.player(r.membershipId))).except(rooms.orga(m.gameId)).emit('mission:upserted', missionForPlayer(m));
    }
    if (removedFrom.length) this.app.io.to(removedFrom.map((id) => rooms.player(id))).emit('mission:removed', { id: m.id });
  }

  /** Vibration et notification chez les destinataires. */
  private alert(m: Mission, kind: MissionAlertKind, to = m.recipients.map((r) => r.membershipId)) {
    if (to.length) this.app.io.to(to.map((id) => rooms.player(id))).emit('mission:alert', { id: m.id, title: m.title, kind });
  }

  /** Équipe, unité et joueur visés : de cette partie, et cohérents entre eux. */
  private async target(gameId: string, a: Target) {
    const [team] = await this.db.select({ id: teams.id, name: teams.name }).from(teams).where(and(eq(teams.id, a.teamId), eq(teams.gameId, gameId)));
    if (!team) throw notFound('Équipe introuvable.');
    const members = await this.db
      .select({ id: memberships.id, teamId: memberships.teamId, unitId: memberships.unitId, level: memberships.level, name: nameOf })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt), eq(memberships.marshal, false)));
    let name = team.name;
    if (a.target === 'unit') {
      const [u] = await this.db.select({ name: units.name, teamId: units.teamId }).from(units).where(and(eq(units.id, a.unitId!), eq(units.gameId, gameId)));
      if (!u || u.teamId !== team.id) throw notFound('Unité introuvable dans cette équipe.');
      name = u.name;
    }
    if (a.target === 'member') {
      const m = members.find((x) => x.id === a.membershipId);
      if (!m || m.teamId !== team.id) throw notFound('Joueur introuvable dans cette équipe.');
      name = m.name;
    }
    return { team, members, name };
  }

  /** Zone et départ automatique : tout ce qu'ils citent doit être de cette partie. */
  private async checkRefs(gameId: string, id: string | null, input: Input) {
    const zone = async (zoneId: string) => {
      const [z] = await this.db.select({ id: zones.id }).from(zones).where(and(eq(zones.id, zoneId), eq(zones.gameId, gameId), isNull(zones.deletedAt)));
      if (!z) throw notFound('Zone introuvable.');
    };
    if (input.zoneId) await zone(input.zoneId);
    if (!input.launch) return;
    const { to, when } = input.launch as MissionLaunch;
    await this.target(gameId, to);
    if (when.kind === 'zone') await zone(when.zoneId);
    if (when.kind === 'zone' || when.kind === 'flag') {
      const [t] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, when.teamId), eq(teams.gameId, gameId)));
      if (!t) throw notFound('Équipe introuvable.');
    }
    if (when.kind === 'flag') {
      const [f] = await this.db.select({ id: flags.id }).from(flags).where(and(eq(flags.id, when.flagId), eq(flags.gameId, gameId)));
      if (!f) throw notFound('Drapeau introuvable.');
    }
    if (when.kind === 'mission') {
      if (when.missionId === id) throw new HttpError(400, 'VALIDATION', 'Une mission ne peut pas attendre sa propre fin.');
      await this.get(gameId, when.missionId);
    }
  }

  /** Phases à enregistrer : une phase déjà faite le reste ; la forme simple (textes) retrouve ses photos et icônes. */
  private phases(input: Input, before: MissionPhase[]): MissionPhase[] {
    if (!input.phases) return (input.objectives ?? []).map((text) => before.find((p) => p.text === text) ?? { id: randomUUID(), text, photoIds: [], icons: [], doneAt: null });
    return (input.phases as Array<Omit<MissionPhase, 'doneAt'>>).map((p) => ({ ...p, doneAt: before.find((x) => x.id === p.id)?.doneAt ?? null }));
  }

  /** Colonnes communes ; un champ facultatif absent (`undefined`) n'est pas touché. */
  private columns(input: Input, before: MissionPhase[]) {
    return {
      title: input.title,
      description: input.description ?? '',
      phases: this.phases(input, before),
      progressive: input.progressive,
      photoIds: input.photoIds ?? [],
      icons: input.icons as Mission['icons'] | undefined,
      lon: input.position?.[0] ?? null,
      lat: input.position?.[1] ?? null,
      zoneId: input.zoneId,
      durationMin: input.durationMin,
      failOnTimeout: input.failOnTimeout,
      rewardScore: input.rewardScore,
      rewardCommand: input.rewardCommand,
      launch: input.launch as MissionLaunch | null | undefined,
    };
  }

  private async running(gameId: string): Promise<boolean> {
    const [g] = await this.db.select({ status: games.status }).from(games).where(eq(games.id, gameId));
    return g?.status === 'running';
  }

  /** Décompte : une échéance partie en cours, sinon un temps restant gardé. */
  private clock(leftMs: number | null, running: boolean) {
    return leftMs === null ? { dueAt: null, remainingMs: null } : running ? { dueAt: new Date(Date.now() + leftMs), remainingMs: null } : { dueAt: null, remainingMs: leftMs };
  }

  async create(gameId: string, input: Input): Promise<Mission> {
    await this.checkRefs(gameId, null, input);
    const [row] = await this.db.insert(missions).values({ gameId, ...this.columns(input, []) }).returning({ id: missions.id });
    const m = await this.get(gameId, row!.id);
    this.emit(m);
    return m;
  }

  async update(gameId: string, id: string, input: Input): Promise<Mission> {
    await this.get(gameId, id);
    await this.checkRefs(gameId, id, input);
    const running = await this.running(gameId);
    await this.db.transaction(async (tx) => {
      // Verrou : un chef peut valider une phase pendant que l'orga enregistre.
      const [old] = await tx.select().from(missions).where(eq(missions.id, id)).for('update');
      if (!old) throw notFound('Mission introuvable.');
      const set = { ...this.columns(input, old.phases), updatedAt: new Date() };
      if (old.status !== 'draft') set.launch = null;
      const min = input.durationMin;
      let clock = {};
      if (old.status === 'assigned' && min !== undefined && min !== old.durationMin) {
        const left = old.dueAt ? old.dueAt.getTime() - Date.now() : old.remainingMs;
        clock = this.clock(min === null ? null : left === null || old.durationMin === null ? min * 60_000 : Math.max(1, left + (min - old.durationMin) * 60_000), running);
      }
      await tx.update(missions).set({ ...set, ...clock }).where(eq(missions.id, id));
    });
    const m = await this.get(gameId, id);
    this.emit(m);
    return m;
  }

  async remove(gameId: string, id: string): Promise<void> {
    const m = await this.get(gameId, id);
    await this.db.delete(missions).where(eq(missions.id, id));
    this.app.io.to([rooms.orga(gameId), ...m.recipients.map((r) => rooms.player(r.membershipId))]).emit('mission:removed', { id });
  }

  /** Attribuer (ou réattribuer) : destinataires figés ; accusés, phases, compte rendu et décompte repartent de zéro. */
  async assign(gameId: string, id: string, a: Target): Promise<Mission> {
    const before = await this.get(gameId, id);
    if (before.status === 'success' || before.status === 'failure') throw new HttpError(409, 'CONFLICT', 'Mission déjà jugée.');
    const { team, members, name: targetName } = await this.target(gameId, a);
    const unitList = await loadUnits(this.db, gameId);
    const ids = recipientsOf({ target: a.target, teamId: team.id, unitId: a.unitId, membershipId: a.membershipId }, members, unitList);
    if (!ids.length) throw new HttpError(400, 'VALIDATION', 'Personne ne recevrait cette mission.');
    const clock = this.clock(before.durationMin === null ? null : before.durationMin * 60_000, await this.running(gameId));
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
          phases: before.phases.map((p) => ({ ...p, doneAt: null })),
          report: null,
          launch: null,
          ...clock,
          updatedAt: new Date(),
        })
        .where(eq(missions.id, id));
    });
    const m = await this.get(gameId, id);
    const dropped = before.recipients.map((r) => r.membershipId).filter((x) => !ids.includes(x));
    this.emit(m, dropped);
    this.alert(m, 'new');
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
    return missionForPlayer(next);
  }

  /** Relancer ceux qui n'ont pas accusé réception. */
  async remind(gameId: string, id: string): Promise<void> {
    const m = await this.get(gameId, id);
    if (m.status !== 'assigned') throw new HttpError(409, 'CONFLICT', 'Mission pas en cours.');
    this.alert(m, 'remind', m.recipients.filter((r) => !r.ackAt).map((r) => r.membershipId));
  }

  /** La mission en cours, si ce joueur est un de ses chefs. */
  private async asLeader(gameId: string, id: string, membershipId: string): Promise<Mission> {
    const m = await this.get(gameId, id);
    if (m.status === 'draft' || !m.recipients.some((r) => r.membershipId === membershipId)) throw notFound('Mission introuvable.');
    if (!m.leaderIds.includes(membershipId)) throw new HttpError(403, 'FORBIDDEN', 'Réservé au chef des destinataires.');
    if (m.status !== 'assigned') throw new HttpError(409, 'CONFLICT', 'Mission pas en cours.');
    return m;
  }

  /** Phase faite (chef des destinataires ou orga), ou rouverte (orga seulement). */
  async setPhase(gameId: string, id: string, phaseId: string, done: boolean, actor: ChatActor): Promise<Mission> {
    const seen = actor.kind === 'member' ? missionForPlayer(await this.asLeader(gameId, id, actor.membershipId)) : await this.get(gameId, id);
    if (seen.status !== 'assigned') throw new HttpError(409, 'CONFLICT', 'Mission pas en cours.');
    const phase = seen.phases.find((p) => p.id === phaseId);
    if (!phase) throw notFound('Phase introuvable.');
    if (actor.kind === 'member' && !done) throw new HttpError(403, 'FORBIDDEN', 'Seul l\'orga peut rouvrir une phase.');
    if (!!phase.doneAt === done) return seen;
    await this.db.transaction(async (tx) => {
      const [row] = await tx.select({ phases: missions.phases }).from(missions).where(eq(missions.id, id)).for('update');
      if (!row) throw notFound('Mission introuvable.');
      const doneAt = done ? new Date().toISOString() : null;
      await tx.update(missions).set({ phases: row.phases.map((p) => (p.id === phaseId ? { ...p, doneAt } : p)), updatedAt: new Date() }).where(eq(missions.id, id));
    });
    const m = await this.get(gameId, id);
    this.emit(m);
    if (done && m.progressive && currentPhase(m)) this.alert(m, 'phase');
    const by = actor.kind === 'member' ? (m.recipients.find((r) => r.membershipId === actor.membershipId)?.name ?? '?') : null;
    await logEvent(this.app, { gameId, type: 'mission_phase', payload: { missionId: id, title: m.title, phase: phase.text, done, name: by, teamId: m.teamId }, visibleToTeamIds: m.teamId ? [m.teamId] : [], isKeyEvent: done });
    return actor.kind === 'member' ? missionForPlayer(m) : m;
  }

  /** Compte rendu d'un chef : la mission attend le verdict de l'orga. Le dernier envoyé remplace le précédent. */
  async report(gameId: string, id: string, input: MissionReportInput, membershipId: string): Promise<Mission> {
    const m = await this.asLeader(gameId, id, membershipId);
    const name = m.recipients.find((r) => r.membershipId === membershipId)!.name;
    const text = cleanText(input.text ?? '');
    await this.db
      .update(missions)
      .set({ report: { membershipId, name, at: new Date().toISOString(), text, photoIds: input.photoIds ?? [], position: input.position ?? null }, updatedAt: new Date() })
      .where(eq(missions.id, id));
    const next = await this.get(gameId, id);
    this.emit(next);
    await logEvent(this.app, { gameId, type: 'mission_report', payload: { missionId: id, title: m.title, name, text, position: input.position ?? null, teamId: m.teamId }, visibleToTeamIds: [], isKeyEvent: true });
    return missionForPlayer(next);
  }

  /** Verdict de l'orga : la mission se décroche du chat ; points éventuels à l'équipe. */
  async resolve(gameId: string, id: string, r: MissionResolve & { scoreDelta: number; commandDelta: number }, expired = false): Promise<Mission> {
    const m = await this.get(gameId, id);
    if (m.status !== 'assigned' || !m.teamId) throw new HttpError(409, 'CONFLICT', 'Mission pas attribuée, ou déjà jugée.');
    const [won] = await this.db
      .update(missions)
      .set({ status: r.result, resolvedAt: new Date(), dueAt: null, remainingMs: null, scoreDelta: r.scoreDelta, commandDelta: r.commandDelta, updatedAt: new Date() })
      .where(and(eq(missions.id, id), eq(missions.status, 'assigned')))
      .returning({ id: missions.id });
    // Deux verdicts en même temps (orga et fin du temps) : un seul compte, les points aussi.
    if (!won) throw new HttpError(409, 'CONFLICT', 'Mission déjà jugée.');
    const verdict = r.result === 'success' ? 'réussie' : 'échouée';
    if (r.scoreDelta) await this.app.scores.adjust(gameId, { teamId: m.teamId, delta: r.scoreDelta, reason: `Mission « ${m.title} » ${verdict}`.slice(0, 120) }, 'Orga');
    if (r.commandDelta) await this.app.command.adjust(gameId, m.teamId, r.commandDelta, `Mission « ${m.title} » ${verdict}`);
    const next = await this.get(gameId, id);
    this.emit(next);
    this.alert(next, r.result);
    await logEvent(this.app, {
      gameId,
      type: 'mission_resolved',
      payload: { missionId: id, title: m.title, result: r.result, teamId: m.teamId, targetName: m.targetName, scoreDelta: r.scoreDelta, commandDelta: r.commandDelta, expired },
      visibleToTeamIds: [m.teamId],
      isKeyEvent: true,
    });
    return next;
  }

  /** Le décompte s'arrête quand la partie n'est plus en cours, et reprend avec elle. */
  async onStatus(gameId: string, to: GameStatus): Promise<void> {
    const rows = await this.db.select().from(missions).where(and(eq(missions.gameId, gameId), eq(missions.status, 'assigned')));
    for (const r of rows) {
      if (to === 'running' ? !r.remainingMs : !r.dueAt) continue;
      const left = r.dueAt ? Math.max(1, r.dueAt.getTime() - Date.now()) : r.remainingMs;
      await this.db.update(missions).set(this.clock(left, to === 'running')).where(eq(missions.id, r.id));
      this.emit(await this.get(gameId, r.id));
    }
  }

  /** Boucle (1 s) des parties en cours : départs automatiques, puis temps écoulés. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rows = await this.db
        .select({ m: missions })
        .from(missions)
        .innerJoin(games, eq(games.id, missions.gameId))
        .where(and(eq(games.status, 'running'), or(and(eq(missions.status, 'draft'), isNotNull(missions.launch)), and(eq(missions.status, 'assigned'), isNotNull(missions.dueAt)))));
      for (const { m } of rows) {
        try {
          if (m.status === 'draft') {
            if (await this.launchDue(m.launch!, now)) await this.assign(m.gameId, m.id, m.launch!.to);
          } else if (m.dueAt!.getTime() <= now) await this.expire(m);
        } catch (err) {
          // Personne à qui l'envoyer pour l'instant, ou mission jugée entre-temps : nouvel essai au prochain tour.
          if (!(err instanceof HttpError)) this.app.log.error(err);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async expire(m: Row): Promise<void> {
    if (m.failOnTimeout && !m.report) {
      await this.resolve(m.gameId, m.id, { result: 'failure', scoreDelta: 0, commandDelta: 0 }, true);
      return;
    }
    await this.db.update(missions).set({ dueAt: null, remainingMs: 0 }).where(and(eq(missions.id, m.id), eq(missions.status, 'assigned')));
    this.emit(await this.get(m.gameId, m.id));
    await logEvent(this.app, { gameId: m.gameId, type: 'mission_expired', payload: { missionId: m.id, title: m.title, targetName: m.targetName, teamId: m.teamId }, visibleToTeamIds: m.teamId ? [m.teamId] : [], isKeyEvent: true });
  }

  /** La condition de départ est-elle remplie ? On lit l'état courant : un redémarrage du serveur ne fait rien rater. */
  private async launchDue({ when }: MissionLaunch, now: number): Promise<boolean> {
    switch (when.kind) {
      case 'time':
        return Date.parse(when.at) <= now;
      case 'mission': {
        const [m] = await this.db.select({ status: missions.status }).from(missions).where(eq(missions.id, when.missionId));
        return when.result === 'any' ? m?.status === 'success' || m?.status === 'failure' : m?.status === when.result;
      }
      case 'flag': {
        const [f] = await this.db.select({ owner: flags.ownerTeamId }).from(flags).where(eq(flags.id, when.flagId));
        return f?.owner === when.teamId;
      }
      case 'zone': {
        const [hit] = await this.db
          .select({ id: memberships.id })
          .from(positions)
          .innerJoin(memberships, eq(memberships.id, positions.membershipId))
          .innerJoin(zones, eq(zones.id, when.zoneId))
          .where(
            and(
              eq(memberships.teamId, when.teamId),
              isNull(memberships.removedAt),
              eq(memberships.marshal, false),
              isNull(zones.deletedAt),
              gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
              sql`case when ${zones.shape} = 'circle'
                    then ST_DWithin(${zones.geometry}::geography, ${positions.point}::geography, (${zones.style}->>'radius')::float8)
                    else ST_Covers(${zones.geometry}, ${positions.point}) end`,
            ),
          )
          .limit(1);
        return !!hit;
      }
    }
  }
}
