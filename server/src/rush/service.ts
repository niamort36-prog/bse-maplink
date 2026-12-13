import { and, eq, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { advanceRush, canTransition, currentSector, rushRulesOf, STALE_AFTER_MS, type GameStatus, type RushReason, type RushRules, type RushState } from '@bse/shared';
import { games, memberships, positions, rushState, teams, zones } from '../db/schema.js';
import { loadGame, modesOf } from '../access/games.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { applyGameStatus } from '../games/status.js';

const TICK_MS = 1_000;
/** Un redémarrage ou une boucle en retard ne compte jamais plus que ça d'un coup. */
const MAX_STEP_MS = 5_000;
/** Même sans changement, l'état repart de temps en temps (temps de jeu). */
const REFRESH_MS = 5_000;

type Row = typeof rushState.$inferSelect;

/**
 * Mode « Ruée » (D87). Chaque seconde, le serveur compte les joueurs de chaque
 * camp (position fraîche, ni touchés ni hors jeu) dans le secteur actif, fait
 * avancer ou reculer sa barre, et le donne aux attaquants quand elle est
 * pleine. Un secteur pris ne se reprend pas.
 */
export class RushService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private last = new Map<string, number>();
  /** Effectifs et contestation du secteur actif, par partie (en mémoire). */
  private live = new Map<string, { attackers: number; defenders: number; contested: boolean }>();
  /** Secteur dont l'attaque a déjà été annoncée aux défenseurs. */
  private warned = new Map<string, string>();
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

  /** Règles envoyées par l'orga : équipe et zones de cette partie, zones fermées, pas de doublon. */
  async checkRules(gameId: string, rules: RushRules): Promise<RushRules> {
    if (rules.attackerTeamId) {
      const [t] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, rules.attackerTeamId), eq(teams.gameId, gameId)));
      if (!t) throw new HttpError(400, 'VALIDATION', 'Équipe attaquante inconnue dans cette partie.');
    }
    const ids = rules.sectors.map((s) => s.zoneId);
    if (new Set(ids).size !== ids.length) throw new HttpError(400, 'VALIDATION', 'Une zone ne peut servir qu\'une fois dans la Ruée.');
    if (rules.baseZoneId && ids.includes(rules.baseZoneId)) throw new HttpError(400, 'VALIDATION', 'La zone de départ ne peut pas être un secteur.');
    const all = [...ids, ...(rules.baseZoneId ? [rules.baseZoneId] : [])];
    if (all.length) {
      const found = await this.db
        .select({ id: zones.id, shape: zones.shape })
        .from(zones)
        .where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt), inArray(zones.id, all)));
      if (found.length !== all.length) throw new HttpError(400, 'VALIDATION', 'Zone inconnue dans cette partie.');
      if (found.some((z) => z.shape === 'line')) throw new HttpError(400, 'VALIDATION', 'Une ligne n\'a pas d\'intérieur : choisissez une zone fermée.');
    }
    return rules;
  }

  private async game(gameId: string) {
    const [g] = await this.db.select({ settings: games.settings, status: games.status }).from(games).where(eq(games.id, gameId));
    if (!g) return null;
    return { rules: rushRulesOf((g.settings as { rushRules?: unknown } | null)?.rushRules), on: modesOf(g.settings).includes('rush'), status: g.status };
  }

  private async row(gameId: string): Promise<Row | undefined> {
    const [r] = await this.db.select().from(rushState).where(eq(rushState.gameId, gameId));
    return r;
  }

  /** Secteurs encore là (une zone effacée sort simplement de la Ruée). */
  private async liveSectors(gameId: string, rules: RushRules) {
    const ids = rules.sectors.map((s) => s.zoneId);
    if (!ids.length) return [];
    const found = new Set(
      (await this.db.select({ id: zones.id }).from(zones).where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt), inArray(zones.id, ids)))).map((z) => z.id),
    );
    return rules.sectors.filter((s) => found.has(s.zoneId));
  }

  async state(gameId: string, orga: boolean): Promise<RushState> {
    const g = await this.game(gameId);
    const rules = g?.rules ?? rushRulesOf(null);
    const r = await this.row(gameId);
    const sectors = g ? await this.liveSectors(gameId, rules) : [];
    const captured = new Map((r?.captured ?? []).map((c) => [c.zoneId, c.at]));
    const current = r?.victoryReason ? null : currentSector(sectors, new Set(captured.keys()));
    const live = this.live.get(gameId);
    return {
      enabled: (g?.on ?? false) && rules.attackerTeamId !== null && sectors.length > 0,
      attackerTeamId: rules.attackerTeamId,
      baseZoneId: rules.baseZoneId,
      sectors: sectors.map((s) => ({ zoneId: s.zoneId, capturedAt: captured.get(s.zoneId) ?? null })),
      current,
      progress: current ? (r?.progress ?? 0) : 0,
      contested: current ? (live?.contested ?? false) : false,
      counts: orga && current && live ? { attackers: live.attackers, defenders: live.defenders } : null,
      playedMs: r?.playedMs ?? 0,
      timeLimitMin: rules.timeLimitMin,
      victory: r?.victoryReason
        ? { side: r.victorySide as 'attackers' | 'defenders', teamId: r.victoryTeamId, reason: r.victoryReason as RushReason, at: r.victoryAt!.toISOString() }
        : null,
      at: new Date().toISOString(),
    };
  }

  /** Orgas : l'état complet ; joueurs : sans les effectifs. */
  private async emit(gameId: string, force = false): Promise<void> {
    if (!this.app.io) return;
    const orga = await this.state(gameId, true);
    const key = JSON.stringify([orga.sectors.map((s) => s.capturedAt), orga.current, Math.round(orga.progress * 100), orga.contested, orga.counts, orga.victory?.reason ?? null, orga.enabled]);
    const prev = this.sent.get(gameId);
    const now = Date.now();
    if (!force && prev && prev.key === key && now - prev.at < REFRESH_MS) return;
    this.sent.set(gameId, { key, at: now });
    this.app.io.to(rooms.orga(gameId)).emit('rush:update', { gameId, ...orga });
    this.app.io.to(rooms.game(gameId)).except(rooms.orga(gameId)).emit('rush:update', { gameId, ...orga, counts: null });
  }

  /** Règles ou mode changés par l'orga : chacun reçoit le nouvel état. */
  async changed(gameId: string): Promise<void> {
    await this.emit(gameId, true);
  }

  /** Joueurs de chaque camp dans la zone, position fraîche, ni touchés ni hors jeu. */
  private async presence(gameId: string, zoneId: string, attackerTeamId: string, now: number) {
    const rows = await this.db
      .select({ membershipId: memberships.id, teamId: memberships.teamId })
      .from(positions)
      .innerJoin(memberships, eq(memberships.id, positions.membershipId))
      .innerJoin(zones, eq(zones.id, zoneId))
      .where(
        and(
          eq(positions.gameId, gameId),
          isNull(memberships.removedAt),
          sql`${memberships.teamId} is not null`,
          notInArray(memberships.status, ['hit', 'out']),
          gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
          sql`case when ${zones.shape} = 'circle'
                then ST_DWithin(${zones.geometry}::geography, ${positions.point}::geography, (${zones.style}->>'radius')::float8)
                else ST_Covers(${zones.geometry}, ${positions.point}) end`,
        ),
      );
    const attackers = rows.filter((r) => r.teamId === attackerTeamId);
    return { attackers, defenders: rows.length - attackers.length };
  }

  private async zoneInfo(zoneId: string): Promise<{ name: string; hidden: boolean }> {
    const [z] = await this.db.select({ name: zones.name, style: zones.style }).from(zones).where(eq(zones.id, zoneId));
    return { name: z?.name ?? '?', hidden: (z?.style as { hideName?: boolean } | null)?.hideName === true };
  }

  /** Alerte à toute la partie ; nom caché aux joueurs si l'orga l'a demandé (D80). */
  private async alert(gameId: string, zoneId: string, to: string[], now: number, text: (name: string | null) => string): Promise<void> {
    const { name, hidden } = await this.zoneInfo(zoneId);
    const orga = rooms.orga(gameId);
    const alert = { zoneId, zoneName: name, event: 'enter' as const, message: text(name), at: new Date(now).toISOString() };
    this.app.io?.to(orga).emit('zone:alert', alert);
    this.app.io?.to(to).except(orga).emit('zone:alert', hidden ? { ...alert, zoneName: '', message: text(null) } : alert);
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const running = await this.db.select({ id: games.id, settings: games.settings }).from(games).where(eq(games.status, 'running'));
      const ids = new Set(running.map((g) => g.id));
      for (const id of [...this.last.keys()]) if (!ids.has(id)) this.last.delete(id);
      for (const g of running) {
        if (!modesOf(g.settings).includes('rush')) continue;
        await this.step(g.id, rushRulesOf((g.settings as { rushRules?: unknown } | null)?.rushRules), now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async step(gameId: string, rules: RushRules, now: number): Promise<void> {
    const prevAt = this.last.get(gameId);
    this.last.set(gameId, now);
    const r = await this.row(gameId);
    if (r?.victoryReason || !rules.attackerTeamId) return;
    const sectors = await this.liveSectors(gameId, rules);
    const captured = r?.captured ?? [];
    const current = currentSector(sectors, new Set(captured.map((c) => c.zoneId)));
    if (!current) return;
    const dt = prevAt === undefined ? 0 : Math.min(Math.max(0, now - prevAt), MAX_STEP_MS);
    const p = await this.presence(gameId, current, rules.attackerTeamId, now);
    const res = advanceRush(r?.progress ?? 0, {
      attackers: p.attackers.length,
      defenders: p.defenders,
      dtMs: dt,
      captureSec: rules.captureSec,
      maxMultiplier: rules.maxMultiplier,
      defendersDrain: rules.defendersDrain,
      canProgress: true,
    });
    this.live.set(gameId, { attackers: p.attackers.length, defenders: p.defenders, contested: res.contested });
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    const defenders = teamIds.filter((id) => id !== rules.attackerTeamId);

    // Première avancée sur un secteur : les défenseurs sont prévenus, une fois.
    if (res.progress > 0 && (r?.progress ?? 0) === 0 && this.warned.get(gameId) !== current) {
      this.warned.set(gameId, current);
      await this.alert(gameId, current, defenders.map(rooms.team), now, (name) => (name ? `Ruée : « ${name} » est attaqué` : 'Ruée : secteur attaqué'));
    }

    const nextCaptured = res.captured ? [...captured, { zoneId: current, at: new Date(now).toISOString() }] : captured;
    await this.db
      .insert(rushState)
      .values({ gameId, captured: nextCaptured, progress: res.captured ? 0 : res.progress, playedMs: dt })
      .onConflictDoUpdate({ target: rushState.gameId, set: { captured: nextCaptured, progress: res.captured ? 0 : res.progress, playedMs: sql`${rushState.playedMs} + ${dt}` } });

    if (res.captured) {
      const { name } = await this.zoneInfo(current);
      await logEvent(this.app, {
        gameId,
        type: 'rush_captured',
        payload: { zoneId: current, zoneName: name, teamId: rules.attackerTeamId, membershipIds: p.attackers.map((a) => a.membershipId), index: nextCaptured.length, total: sectors.length },
        visibleToTeamIds: teamIds,
        isKeyEvent: true,
        occurredAt: new Date(now),
      });
      await this.app.command?.award(gameId, rules.attackerTeamId, 'rushSector', now, name);
      const left = sectors.length - nextCaptured.length;
      await this.alert(gameId, current, [rooms.game(gameId)], now, (n) =>
        left > 0 ? (n ? `Ruée : « ${n} » est tombé. Repli sur le secteur suivant` : 'Ruée : secteur tombé. Repli sur le suivant') : n ? `Ruée : « ${n} » est tombé, dernier secteur` : 'Ruée : dernier secteur tombé',
      );
      if (left === 0) await this.decide(gameId, 'attackers', rules.attackerTeamId, 'captured', rules, now);
    } else if (rules.timeLimitMin !== null && (r?.playedMs ?? 0) + dt >= rules.timeLimitMin * 60_000) {
      await this.decide(gameId, 'defenders', defenders.length === 1 ? defenders[0]! : null, 'time', rules, now);
    }
    await this.emit(gameId, res.captured);
  }

  private async decide(gameId: string, side: 'attackers' | 'defenders', teamId: string | null, reason: RushReason, rules: RushRules, now: number): Promise<void> {
    const [won] = await this.db
      .insert(rushState)
      .values({ gameId, victorySide: side, victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) })
      .onConflictDoUpdate({ target: rushState.gameId, set: { victorySide: side, victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) }, where: sql`${rushState.victoryReason} is null` })
      .returning();
    if (!won) return;
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'rush_victory', payload: { side, teamId, reason }, visibleToTeamIds: teamIds, isKeyEvent: true, occurredAt: new Date(now) });
    const text = side === 'attackers' ? 'Ruée : tous les secteurs sont pris, victoire des attaquants' : reason === 'time' ? 'Ruée : temps écoulé, victoire de la défense' : 'Ruée : fin de partie, victoire de la défense';
    this.app.io?.to(rooms.game(gameId)).emit('zone:alert', { zoneId: `rush-${gameId}`, zoneName: 'Ruée', event: 'enter', message: text, at: new Date(now).toISOString() });
    await this.emit(gameId, true);
    if (rules.onVictory === 'end' && reason !== 'ended') {
      const game = await loadGame(this.db, gameId);
      if (canTransition(game.status, 'ended')) await applyGameStatus(this.app, game, 'ended');
    }
  }

  /** La pause arrête le compteur ; la fin sans toutes les prises donne la victoire à la défense. */
  async onStatus(gameId: string, to: GameStatus): Promise<void> {
    if (to !== 'running') this.last.delete(gameId);
    if (to !== 'ended') return;
    const g = await this.game(gameId);
    if (!g?.on || !g.rules.attackerTeamId) return;
    const r = await this.row(gameId);
    if (r?.victoryReason) return;
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    const defenders = teamIds.filter((id) => id !== g.rules.attackerTeamId);
    await this.decide(gameId, 'defenders', defenders.length === 1 ? defenders[0]! : null, 'ended', g.rules, Date.now());
  }

  /** Remise à zéro par l'orga : secteurs, barre, temps de jeu, victoire. */
  async reset(gameId: string): Promise<RushState> {
    await this.db.delete(rushState).where(eq(rushState.gameId, gameId));
    this.last.delete(gameId);
    this.live.delete(gameId);
    this.warned.delete(gameId);
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'rush_reset', payload: {}, visibleToTeamIds: teamIds, isKeyEvent: true });
    await this.emit(gameId, true);
    return this.state(gameId, true);
  }
}
