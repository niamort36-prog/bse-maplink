import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  advanceEscort,
  canTransition,
  escortRulesOf,
  type EscortPause,
  type EscortProgress,
  type EscortReason,
  type EscortRules,
  type EscortState,
  type GameStatus,
} from '@bse/shared';
import { escortState, games, memberships, players, positions, teams, zones } from '../db/schema.js';
import { loadGame, modesOf } from '../access/games.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { applyGameStatus } from '../games/status.js';

const TICK_MS = 1_000;
/** Un redémarrage ou une boucle en retard ne compte jamais plus que ça d'un coup. */
const MAX_STEP_MS = 5_000;
/** Position plus vieille : l'escorté est « sans signal », l'avancement attend. */
const STALE_AFTER_MS = 60_000;
/** Même sans changement, l'état repart de temps en temps (temps de jeu, avancement). */
const REFRESH_MS = 5_000;

type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };
type Row = typeof escortState.$inferSelect;

/**
 * Mode « escorte » (D77). Le serveur suit la position de l'escorté, compte le
 * temps passé dans les zones d'étape (pause quand il sort, reprise au retour),
 * prévient les adversaires à son entrée dans une zone, et décide la victoire.
 */
export class EscortService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private last = new Map<string, number>();
  /** Où l'avancement compte et pourquoi il attend, par partie (en mémoire : recalculé à chaque passage). */
  private live = new Map<string, { current: string | null; paused: EscortPause | null }>();
  private sent = new Map<string, { key: string; at: number }>();

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick().catch((err: unknown) => this.app.log.error(err)), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Vérifie les règles envoyées par l'orga : escorté et zones de cette partie, pas de zone en double. */
  async checkRules(gameId: string, rules: EscortRules): Promise<EscortRules> {
    if (rules.vipMembershipId) {
      const [m] = await this.db
        .select({ id: memberships.id, teamId: memberships.teamId })
        .from(memberships)
        .where(and(eq(memberships.id, rules.vipMembershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
      if (!m) throw new HttpError(400, 'VALIDATION', 'Escorté inconnu dans cette partie.');
      if (!m.teamId) throw new HttpError(400, 'VALIDATION', 'L\'escorté doit appartenir à une équipe.');
    }
    const ids = rules.steps.map((s) => s.zoneId);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'VALIDATION', 'Une zone ne peut servir qu\'une fois dans l\'escorte.');
    if (ids.length) {
      const found = await this.db
        .select({ id: zones.id, shape: zones.shape })
        .from(zones)
        .where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt), inArray(zones.id, ids)));
      if (found.length !== ids.length) throw new HttpError(400, 'VALIDATION', 'Zone inconnue dans cette partie.');
      if (found.some((z) => z.shape === 'line')) throw new HttpError(400, 'VALIDATION', 'Une ligne n\'a pas d\'intérieur : choisissez une zone fermée.');
    }
    return rules;
  }

  private async game(gameId: string) {
    const [g] = await this.db.select({ settings: games.settings, status: games.status }).from(games).where(eq(games.id, gameId));
    if (!g) return null;
    return { rules: escortRulesOf((g.settings as { escortRules?: unknown } | null)?.escortRules), on: modesOf(g.settings).includes('escort'), status: g.status };
  }

  private async row(gameId: string): Promise<Row | undefined> {
    const [r] = await this.db.select().from(escortState).where(eq(escortState.gameId, gameId));
    return r;
  }

  private async vip(membershipId: string | null) {
    if (!membershipId) return null;
    const [m] = await this.db
      .select({ id: memberships.id, teamId: memberships.teamId, status: memberships.status, removedAt: memberships.removedAt, name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(eq(memberships.id, membershipId));
    return m && !m.removedAt ? m : null;
  }

  /** Zones d'étape encore là (une zone effacée sort simplement de l'escorte). */
  private async liveSteps(gameId: string, rules: EscortRules) {
    const ids = rules.steps.map((s) => s.zoneId);
    if (!ids.length) return [];
    const found = new Set(
      (await this.db.select({ id: zones.id }).from(zones).where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt), inArray(zones.id, ids)))).map((z) => z.id),
    );
    return rules.steps.filter((s) => found.has(s.zoneId));
  }

  /** État vu par l'appelant : tout pour l'équipe qui escorte et les orgas, le minimum pour les adversaires. */
  async state(gameId: string, viewer: Viewer): Promise<EscortState> {
    const g = await this.game(gameId);
    const rules = g?.rules ?? escortRulesOf(null);
    const vip = await this.vip(rules.vipMembershipId);
    const attackerTeamId = vip?.teamId ?? null;
    const full = viewer.kind === 'orga' || (attackerTeamId !== null && viewer.teamId === attackerTeamId);
    const r = await this.row(gameId);
    const done = new Set(r?.done ?? []);
    const steps = g ? await this.liveSteps(gameId, rules) : [];
    const live = this.live.get(gameId);
    return {
      enabled: (g?.on ?? false) && vip !== null && steps.length > 0,
      attackerTeamId,
      vip: full && vip ? { membershipId: vip.id, name: vip.name } : null,
      ordered: rules.ordered,
      steps: steps.map((s) => ({
        zoneId: s.zoneId,
        holdMs: s.holdSec * 1000,
        alertEnemies: s.alertEnemies,
        // Les adversaires n'apprennent qu'une étape annoncée ; l'arrivée se voit à la victoire.
        done: full || s.alertEnemies ? done.has(s.zoneId) : null,
        progressMs: full ? Math.round(r?.progress?.[s.zoneId] ?? 0) : null,
      })),
      current: full ? (live?.current ?? null) : null,
      paused: full ? (live?.paused ?? null) : null,
      playedMs: r?.playedMs ?? 0,
      timeLimitMin: rules.timeLimitMin,
      victory: r?.victoryReason
        ? { side: r.victorySide as 'attackers' | 'defenders', teamId: r.victoryTeamId, reason: r.victoryReason as EscortReason, at: r.victoryAt!.toISOString() }
        : null,
      at: new Date().toISOString(),
    };
  }

  /** Envoie à chaque room l'état qu'elle a le droit de voir. */
  private async emit(gameId: string, force = false): Promise<void> {
    if (!this.app.io) return;
    const orga = await this.state(gameId, { kind: 'orga' });
    const key = JSON.stringify([orga.steps.map((s) => [s.done, Math.floor((s.progressMs ?? 0) / 1000)]), orga.current, orga.paused, orga.victory?.reason ?? null, orga.enabled]);
    const prev = this.sent.get(gameId);
    const now = Date.now();
    if (!force && prev && prev.key === key && now - prev.at < REFRESH_MS) return;
    this.sent.set(gameId, { key, at: now });
    this.app.io.to(rooms.orga(gameId)).emit('escort:update', { gameId, ...orga });
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    for (const teamId of teamIds) {
      const s = teamId === orga.attackerTeamId ? orga : await this.state(gameId, { kind: 'member', teamId });
      this.app.io.to(rooms.team(teamId)).except(rooms.orga(gameId)).emit('escort:update', { gameId, ...s });
    }
  }

  private async save(gameId: string, p: EscortProgress, addPlayed: number): Promise<void> {
    await this.db
      .insert(escortState)
      .values({ gameId, progress: p.progress, done: p.done, inside: p.inside, playedMs: addPlayed })
      .onConflictDoUpdate({ target: escortState.gameId, set: { progress: p.progress, done: p.done, inside: p.inside, playedMs: sql`${escortState.playedMs} + ${addPlayed}` } });
  }

  /** Zones d'étape où se trouve l'escorté (null = pas de position récente). */
  private async insideZones(membershipId: string, zoneIds: string[], now: number): Promise<string[] | null> {
    const [pos] = await this.db
      .select({ lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})` })
      .from(positions)
      .where(and(eq(positions.membershipId, membershipId), gt(positions.recordedAt, new Date(now - STALE_AFTER_MS))));
    if (!pos) return null;
    if (!zoneIds.length) return [];
    const point = sql`ST_SetSRID(ST_MakePoint(${pos.lon}, ${pos.lat}), 4326)`;
    const rows = await this.db
      .select({ id: zones.id })
      .from(zones)
      .where(
        and(
          inArray(zones.id, zoneIds),
          isNull(zones.deletedAt),
          sql`case when ${zones.shape} = 'circle'
                then ST_DWithin(${zones.geometry}::geography, ${point}::geography, (${zones.style}->>'radius')::float8)
                else ST_Covers(${zones.geometry}, ${point}) end`,
        ),
      );
    return rows.map((r) => r.id);
  }

  /**
   * Alerte d'escorte (comme une alerte de zone) à l'orga et aux équipes données.
   * Nom caché aux joueurs (D80) : l'orga le garde, les équipes reçoivent l'alerte sans lui.
   */
  private async alert(gameId: string, zoneId: string, playerRooms: string[], now: number, text: (name: string | null) => string): Promise<void> {
    const { name, hidden } = await this.zoneInfo(zoneId);
    const at = new Date(now).toISOString();
    const orga = rooms.orga(gameId);
    const alert = { zoneId, zoneName: name, event: 'enter' as const, message: text(name), at };
    if (!hidden) {
      this.app.io?.to([orga, ...playerRooms]).emit('zone:alert', alert);
      return;
    }
    this.app.io?.to(orga).emit('zone:alert', alert);
    this.app.io?.to(playerRooms).except(orga).emit('zone:alert', { ...alert, zoneName: '', message: text(null) });
  }

  private async zoneName(zoneId: string): Promise<string> {
    return (await this.zoneInfo(zoneId)).name;
  }

  /** Nom de la zone et s'il est caché aux joueurs (D80). */
  private async zoneInfo(zoneId: string): Promise<{ name: string; hidden: boolean }> {
    const [z] = await this.db.select({ name: zones.name, style: zones.style }).from(zones).where(eq(zones.id, zoneId));
    return { name: z?.name ?? '?', hidden: (z?.style as { hideName?: boolean } | null)?.hideName === true };
  }

  /** Boucle (1 s) des parties en cours en mode escorte. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const running = await this.db.select({ id: games.id, settings: games.settings }).from(games).where(eq(games.status, 'running'));
      const ids = new Set(running.map((g) => g.id));
      for (const id of [...this.last.keys()]) if (!ids.has(id)) this.last.delete(id);
      for (const g of running) {
        if (!modesOf(g.settings).includes('escort')) continue;
        await this.step(g.id, escortRulesOf((g.settings as { escortRules?: unknown } | null)?.escortRules), now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async step(gameId: string, rules: EscortRules, now: number): Promise<void> {
    const prevAt = this.last.get(gameId);
    this.last.set(gameId, now);
    const r = await this.row(gameId);
    if (r?.victoryReason) return;
    const vip = await this.vip(rules.vipMembershipId);
    const steps = await this.liveSteps(gameId, rules);
    if (!vip || !vip.teamId || steps.length === 0) return;
    const dt = prevAt === undefined ? 0 : Math.min(Math.max(0, now - prevAt), MAX_STEP_MS);
    const inside = await this.insideZones(vip.id, steps.map((s) => s.zoneId), now);
    const hit = vip.status === 'hit' || vip.status === 'out';
    const res = advanceEscort(
      { progress: r?.progress ?? {}, done: r?.done ?? [], inside: r?.inside ?? [] },
      { steps, ordered: rules.ordered, insideZoneIds: inside, canProgress: !(rules.pauseWhenHit && hit), dtMs: dt },
    );
    const paused: EscortPause | null = inside === null ? 'signal' : !res.current ? 'outside' : rules.pauseWhenHit && hit ? 'hit' : null;
    this.live.set(gameId, { current: res.current, paused });
    await this.save(gameId, res.next, dt);
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    const enemies = teamIds.filter((id) => id !== vip.teamId);
    // Entrée dans une zone d'étape : l'équipe qui escorte est prévenue, les adversaires si l'étape le dit.
    for (const zoneId of res.entered) {
      const step = steps.find((s) => s.zoneId === zoneId)!;
      const zoneName = await this.zoneName(zoneId);
      await this.alert(gameId, zoneId, [rooms.team(vip.teamId), ...(step.alertEnemies ? enemies.map(rooms.team) : [])], now, (name) =>
        name ? `Escorte : entrée dans « ${name} »` : 'Escorte : étape atteinte',
      );
      await logEvent(this.app, { gameId, type: 'escort_enter', payload: { zoneId, zoneName, teamId: vip.teamId }, visibleToTeamIds: step.alertEnemies ? teamIds : [vip.teamId], occurredAt: new Date(now) });
    }
    for (const zoneId of res.completed) {
      const step = steps.find((s) => s.zoneId === zoneId)!;
      // Temps tenu (option de l'orga) ; inutile pour une étape sans temps (l'entrée l'a annoncée) ou l'arrivée (la victoire suit).
      if (step.alertDone && step.holdSec > 0 && zoneId !== steps.at(-1)!.zoneId) {
        await this.alert(gameId, zoneId, [rooms.team(vip.teamId), ...(step.alertEnemies ? enemies.map(rooms.team) : [])], now, (name) =>
          name ? `Escorte : temps tenu dans « ${name} »` : 'Escorte : temps tenu, étape validée',
        );
      }
      await logEvent(this.app, {
        gameId,
        type: 'escort_step',
        payload: { zoneId, zoneName: await this.zoneName(zoneId), teamId: vip.teamId, final: zoneId === steps.at(-1)!.zoneId },
        visibleToTeamIds: step.alertEnemies ? teamIds : [vip.teamId],
        isKeyEvent: true,
        occurredAt: new Date(now),
      });
      // Économie de perks (D88) : étape ou arrivée, points de commandement pour l'équipe qui escorte.
      await this.app.command?.award(gameId, vip.teamId, zoneId === steps.at(-1)!.zoneId ? 'escortArrived' : 'escortStep', now, await this.zoneName(zoneId));
    }
    const played = (r?.playedMs ?? 0) + dt;
    if (res.arrived) await this.decide(gameId, 'attackers', vip.teamId, 'arrived', rules, now);
    else if (rules.vipOutLoses && vip.status === 'out') await this.decide(gameId, 'defenders', enemies.length === 1 ? enemies[0]! : null, 'vipOut', rules, now);
    else if (rules.timeLimitMin !== null && played >= rules.timeLimitMin * 60_000) await this.decide(gameId, 'defenders', enemies.length === 1 ? enemies[0]! : null, 'time', rules, now);
    await this.emit(gameId, res.entered.length > 0 || res.completed.length > 0);
  }

  private async decide(gameId: string, side: 'attackers' | 'defenders', teamId: string | null, reason: EscortReason, rules: EscortRules, now: number): Promise<void> {
    const [won] = await this.db
      .insert(escortState)
      .values({ gameId, victorySide: side, victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) })
      .onConflictDoUpdate({ target: escortState.gameId, set: { victorySide: side, victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) }, where: sql`${escortState.victoryReason} is null` })
      .returning();
    if (!won) return;
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'escort_victory', payload: { side, teamId, reason }, visibleToTeamIds: teamIds, isKeyEvent: true, occurredAt: new Date(now) });
    const s = await this.state(gameId, { kind: 'orga' });
    const text = side === 'attackers' ? 'Escorte arrivée' : reason === 'vipOut' ? 'Escorté hors jeu' : reason === 'time' ? 'Temps écoulé' : 'Fin de partie';
    this.app.io?.to(rooms.game(gameId)).emit('zone:alert', { zoneId: `escort-${gameId}`, zoneName: 'Escorte', event: 'enter', message: text, at: s.victory?.at ?? new Date(now).toISOString() });
    await this.emit(gameId, true);
    if (rules.onVictory === 'end' && reason !== 'ended') {
      const game = await loadGame(this.db, gameId);
      if (canTransition(game.status, 'ended')) await applyGameStatus(this.app, game, 'ended');
    }
  }

  /** Statut de la partie : la pause arrête le compteur ; la fin sans arrivée donne la victoire à la défense. */
  async onStatus(gameId: string, to: GameStatus): Promise<void> {
    if (to !== 'running') this.last.delete(gameId);
    if (to !== 'ended') return;
    const g = await this.game(gameId);
    if (!g?.on) return;
    const vip = await this.vip(g.rules.vipMembershipId);
    if (!vip?.teamId) return;
    const r = await this.row(gameId);
    if (r?.victoryReason) return;
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    const enemies = teamIds.filter((id) => id !== vip.teamId);
    await this.decide(gameId, 'defenders', enemies.length === 1 ? enemies[0]! : null, 'ended', g.rules, Date.now());
  }

  /** Remise à zéro par l'orga : avancement, temps de jeu, victoire. */
  async reset(gameId: string): Promise<EscortState> {
    await this.db.delete(escortState).where(eq(escortState.gameId, gameId));
    this.last.delete(gameId);
    this.live.delete(gameId);
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'escort_reset', payload: {}, visibleToTeamIds: teamIds, isKeyEvent: true });
    await this.emit(gameId, true);
    return this.state(gameId, { kind: 'orga' });
  }
}
