import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  canTransition,
  captureBonusOf,
  flagRulesOf,
  holdRate,
  victoryCheck,
  type GameStatus,
  type ScoreAdjust,
  type Scoreboard,
  type ScoringRules,
  type VictoryReason,
} from '@bse/shared';
import { flags, flagScores, flagScoreState, games, teams } from '../db/schema.js';
import { modesOf, loadGame } from '../access/games.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';
import { applyGameStatus } from '../games/status.js';

const TICK_MS = 1_000;
/** Un redémarrage ou une boucle en retard ne compte jamais plus que ça d'un coup. */
const MAX_STEP_MS = 5_000;
/** Même sans changement visible, le tableau repart de temps en temps (temps de jeu). */
const REFRESH_MS = 5_000;

/**
 * Score de la capture de drapeaux (D76). Le serveur compte : points de tenue
 * chaque seconde de partie en cours (pauses exclues), bonus de prise,
 * corrections de l'orga ; il décide la victoire (score atteint, tous les
 * drapeaux, temps écoulé, ou en tête quand l'orga termine la partie).
 */
export class ScoreService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** Dernier passage de la boucle, par partie en cours : la pause remet le compteur à zéro. */
  private last = new Map<string, number>();
  /** Dernier tableau envoyé (points arrondis) et quand, par partie. */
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

  private async scoring(gameId: string): Promise<{ rules: ScoringRules; on: boolean; status: GameStatus } | null> {
    const [g] = await this.db.select({ settings: games.settings, status: games.status }).from(games).where(eq(games.id, gameId));
    if (!g) return null;
    const rules = flagRulesOf((g.settings as { flagRules?: unknown } | null)?.flagRules).scoring;
    return { rules, on: rules.enabled && modesOf(g.settings).includes('flags'), status: g.status };
  }

  /** Tableau des scores : toutes les équipes, même à zéro. */
  async board(gameId: string): Promise<Scoreboard> {
    const s = await this.scoring(gameId);
    const teamRows = await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId));
    const rows = await this.db.select().from(flagScores).where(eq(flagScores.gameId, gameId));
    const points = new Map(rows.map((r) => [r.teamId, r.points]));
    const [state] = await this.db.select().from(flagScoreState).where(eq(flagScoreState.gameId, gameId));
    return {
      enabled: s?.on ?? false,
      scores: teamRows.map((t) => ({ teamId: t.id, points: points.get(t.id) ?? 0 })),
      playedMs: state?.playedMs ?? 0,
      victory: state?.victoryReason ? { teamId: state.victoryTeamId, reason: state.victoryReason as VictoryReason, at: state.victoryAt!.toISOString() } : null,
      at: new Date().toISOString(),
    };
  }

  private async emit(gameId: string, force = false): Promise<Scoreboard> {
    const board = await this.board(gameId);
    const key = JSON.stringify([board.enabled, board.scores.map((x) => Math.floor(x.points)), board.victory?.reason ?? null]);
    const prev = this.sent.get(gameId);
    const now = Date.now();
    if (force || !prev || prev.key !== key || now - prev.at >= REFRESH_MS) {
      this.sent.set(gameId, { key, at: now });
      this.app.io?.to(rooms.game(gameId)).emit('score:update', { gameId, ...board });
    }
    return board;
  }

  private async add(gameId: string, teamId: string, delta: number, now: number): Promise<void> {
    if (delta === 0) return;
    await this.db
      .insert(flagScores)
      .values({ gameId, teamId, points: delta, updatedAt: new Date(now) })
      .onConflictDoUpdate({ target: [flagScores.gameId, flagScores.teamId], set: { points: sql`${flagScores.points} + ${delta}`, updatedAt: new Date(now) } });
  }

  /** Une victoire est-elle acquise ? La première seule compte. */
  private async check(gameId: string, rules: ScoringRules, now: number): Promise<void> {
    const board = await this.board(gameId);
    if (board.victory) return;
    const owned = await this.db.select({ ownerTeamId: flags.ownerTeamId }).from(flags).where(eq(flags.gameId, gameId));
    const v = victoryCheck({ rules, scores: board.scores, flags: owned, playedMs: board.playedMs });
    if (v) await this.decide(gameId, v.teamId, v.reason, rules, now);
  }

  private async decide(gameId: string, teamId: string | null, reason: VictoryReason, rules: ScoringRules, now: number): Promise<void> {
    const [won] = await this.db
      .insert(flagScoreState)
      .values({ gameId, victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) })
      .onConflictDoUpdate({ target: flagScoreState.gameId, set: { victoryTeamId: teamId, victoryReason: reason, victoryAt: new Date(now) }, where: sql`${flagScoreState.victoryReason} is null` })
      .returning();
    if (!won) return;
    const board = await this.board(gameId);
    const teamIds = board.scores.map((x) => x.teamId);
    await logEvent(this.app, { gameId, type: 'flag_victory', payload: { teamId, reason, scores: board.scores }, visibleToTeamIds: teamIds, isKeyEvent: true });
    await this.emit(gameId, true);
    // Fin automatique, si l'orga l'a choisie (la partie terminée par l'orga l'est déjà).
    if (rules.onVictory === 'end' && reason !== 'ended') {
      const game = await loadGame(this.db, gameId);
      if (canTransition(game.status, 'ended')) await applyGameStatus(this.app, game, 'ended');
    }
  }

  /** Boucle (1 s) : points de tenue et temps de jeu des parties en cours. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const running = await this.db.select({ id: games.id, settings: games.settings }).from(games).where(eq(games.status, 'running'));
      const ids = new Set(running.map((g) => g.id));
      for (const id of [...this.last.keys()]) if (!ids.has(id)) this.last.delete(id);
      for (const g of running) {
        const rules = flagRulesOf((g.settings as { flagRules?: unknown } | null)?.flagRules).scoring;
        if (!rules.enabled || !modesOf(g.settings).includes('flags')) {
          this.last.delete(g.id);
          continue;
        }
        const prev = this.last.get(g.id);
        this.last.set(g.id, now);
        if (prev === undefined) continue;
        const dt = Math.min(Math.max(0, now - prev), MAX_STEP_MS);
        if (dt === 0) continue;
        await this.db
          .insert(flagScoreState)
          .values({ gameId: g.id, playedMs: dt })
          .onConflictDoUpdate({ target: flagScoreState.gameId, set: { playedMs: sql`${flagScoreState.playedMs} + ${dt}` } });
        const rows = await this.db.select({ ownerTeamId: flags.ownerTeamId, value: flags.value }).from(flags).where(eq(flags.gameId, g.id));
        for (const teamId of new Set(rows.flatMap((r) => (r.ownerTeamId ? [r.ownerTeamId] : [])))) {
          await this.add(g.id, teamId, (holdRate(rows, teamId, rules) * dt) / 60_000, now);
        }
        await this.check(g.id, rules, now);
        await this.emit(g.id);
      }
    } finally {
      this.ticking = false;
    }
  }

  /** Prise d'un drapeau : bonus éventuel, victoire « tous les drapeaux » ou score atteint. */
  async onCaptured(flag: { gameId: string; ownerTeamId: string | null; value: number }, now: number): Promise<void> {
    const s = await this.scoring(flag.gameId);
    if (!s?.on || !flag.ownerTeamId) return;
    await this.add(flag.gameId, flag.ownerTeamId, captureBonusOf(flag, s.rules), now);
    await this.check(flag.gameId, s.rules, now);
    await this.emit(flag.gameId, true);
  }

  /** Changement de statut : la pause arrête le compteur ; la fin désigne l'équipe en tête s'il n'y a pas encore de vainqueur. */
  async onStatus(gameId: string, to: GameStatus): Promise<void> {
    if (to !== 'running') this.last.delete(gameId);
    if (to !== 'ended') return;
    const s = await this.scoring(gameId);
    if (!s?.on) return;
    const board = await this.board(gameId);
    if (board.victory) return;
    const sorted = [...board.scores].sort((a, b) => b.points - a.points);
    const tie = sorted.length > 1 && Math.floor(sorted[0]!.points) === Math.floor(sorted[1]!.points);
    await this.decide(gameId, sorted.length && !tie ? sorted[0]!.teamId : null, 'ended', s.rules, Date.now());
  }

  /** Correction de l'orga (pénalité, bonus de mission), notée au journal avec son motif. */
  async adjust(gameId: string, input: ScoreAdjust, by: string | null): Promise<Scoreboard> {
    const [team] = await this.db.select({ id: teams.id, name: teams.name }).from(teams).where(and(eq(teams.id, input.teamId), eq(teams.gameId, gameId)));
    if (!team) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    const now = Date.now();
    await this.add(gameId, team.id, input.delta, now);
    const board = await this.board(gameId);
    await logEvent(this.app, {
      gameId,
      type: 'score_adjusted',
      payload: { teamId: team.id, team: team.name, delta: input.delta, reason: input.reason, by, points: board.scores.find((x) => x.teamId === team.id)?.points ?? 0 },
      visibleToTeamIds: board.scores.map((x) => x.teamId),
      isKeyEvent: true,
    });
    const s = await this.scoring(gameId);
    if (s?.on) await this.check(gameId, s.rules, now);
    return this.emit(gameId, true);
  }

  /** Remise à zéro (partie d'essai, nouvelle manche) : points, temps de jeu et victoire. */
  async reset(gameId: string): Promise<Scoreboard> {
    await this.db.delete(flagScores).where(eq(flagScores.gameId, gameId));
    await this.db.delete(flagScoreState).where(eq(flagScoreState.gameId, gameId));
    this.last.delete(gameId);
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'score_reset', payload: {}, visibleToTeamIds: teamIds, isKeyEvent: true });
    return this.emit(gameId, true);
  }
}
