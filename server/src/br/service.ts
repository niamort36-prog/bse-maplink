import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  brRulesOf,
  brSides,
  brZoneAt,
  canTransition,
  insideBrZone,
  STALE_AFTER_MS,
  type BrEliminationReason,
  type BrGrid,
  type BrRules,
  type BrState,
  type BrVictoryReason,
  type GameStatus,
  type PlayerStatus,
} from '@bse/shared';
import { brState, games, memberships, players, positions, teams, zones } from '../db/schema.js';
import { loadGame, modesOf } from '../access/games.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms, soloGames } from '../live/rooms.js';
import { applyGameStatus } from '../games/status.js';

const TICK_MS = 1_000;

/** Ce que reçoit un joueur : sans la liste des participants, ni les effectifs si l'orga les cache. */
function forPlayers(s: BrState): BrState {
  const hide = !s.rules.showAlive;
  return { ...s, members: null, ...(hide ? { sides: null, aliveSides: null, alivePlayers: null } : {}) };
}
/** Un redémarrage ou une boucle en retard ne compte jamais plus que ça d'un coup. */
const MAX_STEP_MS = 5_000;
/** Même sans changement, l'état repart de temps en temps (recalage du temps de jeu des appareils). */
const REFRESH_MS = 10_000;
/** Un joueur hors zone reçoit de nouveau son avertissement (reconnexion, écran rallumé). */
const WARN_AGAIN_MS = 5_000;

type Row = typeof brState.$inferSelect;
type Participant = { membershipId: string; teamId: string | null; status: string; name: string; lon: number | null; lat: number | null; fresh: boolean };
type GameInfo = { rules: BrRules; on: boolean; status: GameStatus; defaultCenter: [number, number] | null; grid: BrGrid | null };

/**
 * Battle Royale (D99). Chaque seconde de jeu, le serveur fait avancer le temps
 * de jeu, en déduit la zone (cercle ou carrés verrouillés), compte le temps
 * passé dehors par chaque joueur encore en jeu (position fraîche seulement) et
 * élimine au-delà de la tolérance. Un joueur qui se déclare « hors jeu » est
 * éliminé aussi ; un éliminé reste hors jeu jusqu'à ce que l'orga le remette.
 * Dès qu'il ne reste qu'un camp (joueur en solo, équipe sinon), il gagne.
 */
export class BrService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private last = new Map<string, number>();
  /** Temps passé hors zone (ms), par partie puis par joueur ; remis à zéro en rentrant. */
  private outside = new Map<string, Map<string, { ms: number; warnedAt: number }>>();
  /** Échéance déjà annoncée, et dernier état de zone (pour annoncer les changements). */
  private announced = new Map<string, number>();
  private zoneKey = new Map<string, string>();
  private sent = new Map<string, { key: string; at: number }>();
  private queue: Promise<unknown> = Promise.resolve();
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  async start(): Promise<void> {
    // Parties en solo : les positions ne partent plus aux coéquipiers (rooms.memberAudience).
    const all = await this.db.select({ id: games.id, settings: games.settings }).from(games).where(sql`${games.settings}->'modes' ? 'br'`);
    for (const g of all) if (brRulesOf((g.settings as { brRules?: unknown } | null)?.brRules).solo) soloGames.add(g.id);
    this.timer ??= setInterval(() => void this.tick().catch((err: unknown) => this.app.log.error(err)), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Règles envoyées par l'orga : le quadrillage doit être une zone « quadrillage » de cette partie. */
  async checkRules(gameId: string, rules: BrRules): Promise<BrRules> {
    if (rules.gridZoneId) {
      const [z] = await this.db.select({ type: zones.type }).from(zones).where(and(eq(zones.id, rules.gridZoneId), eq(zones.gameId, gameId), isNull(zones.deletedAt)));
      if (!z || z.type !== 'grid') throw new HttpError(400, 'VALIDATION', 'Choisissez une zone « quadrillage » de cette partie.');
    }
    if (rules.endRadiusM > rules.startRadiusM) throw new HttpError(400, 'VALIDATION', 'Le rayon final doit être plus petit que le rayon de départ.');
    return rules;
  }

  private async game(gameId: string): Promise<GameInfo | null> {
    const [g] = await this.db
      .select({ settings: games.settings, status: games.status, bounds: sql<string | null>`ST_AsGeoJSON(ST_Centroid(${games.bounds}))` })
      .from(games)
      .where(eq(games.id, gameId));
    if (!g) return null;
    const rules = brRulesOf((g.settings as { brRules?: unknown } | null)?.brRules);
    const c = g.bounds ? (JSON.parse(g.bounds) as { coordinates: [number, number] }).coordinates : null;
    let grid: BrGrid | null = null;
    if (rules.gridZoneId) {
      const [z] = await this.db
        .select({ geo: sql<string>`ST_AsGeoJSON(${zones.geometry})`, style: zones.style })
        .from(zones)
        .where(and(eq(zones.id, rules.gridZoneId), isNull(zones.deletedAt)));
      const size = (z?.style as { gridSize?: number | null } | null)?.gridSize;
      const geo = z ? (JSON.parse(z.geo) as { type: string; coordinates: [number, number][][] }) : null;
      if (geo?.type === 'Polygon' && size) grid = { ring: geo.coordinates[0]!, size };
    }
    return { rules, on: modesOf(g.settings).includes('br'), status: g.status, defaultCenter: c, grid };
  }

  /** Pour le replay : règles, centre par défaut et quadrillage (le reste vient du journal). */
  async replayBase(gameId: string): Promise<{ rules: BrRules; defaultCenter: [number, number] | null; grid: BrGrid | null } | null> {
    const g = await this.game(gameId);
    return g ? { rules: g.rules, defaultCenter: g.defaultCenter, grid: g.grid } : null;
  }

  private async row(gameId: string): Promise<Row | undefined> {
    const [r] = await this.db.select().from(brState).where(eq(brState.gameId, gameId));
    return r;
  }

  /** Participants : membres d'une équipe, ni retirés ni Marshalls, avec leur dernière position. */
  private async participants(gameId: string, now: number): Promise<Participant[]> {
    const rows = await this.db
      .select({
        membershipId: memberships.id,
        teamId: memberships.teamId,
        status: memberships.status,
        callsign: players.callsign,
        nickname: players.nickname,
        lon: sql<number | null>`ST_X(${positions.point})`,
        lat: sql<number | null>`ST_Y(${positions.point})`,
        recordedAt: positions.recordedAt,
      })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .leftJoin(positions, eq(positions.membershipId, memberships.id))
      .where(and(eq(memberships.gameId, gameId), isNull(memberships.removedAt), eq(memberships.marshal, false), sql`${memberships.teamId} is not null`));
    return rows.map((r) => ({
      membershipId: r.membershipId,
      teamId: r.teamId,
      status: r.status,
      name: r.callsign || r.nickname,
      lon: r.lon === null ? null : Number(r.lon),
      lat: r.lat === null ? null : Number(r.lat),
      fresh: !!r.recordedAt && r.recordedAt.getTime() > now - STALE_AFTER_MS,
    }));
  }

  async state(gameId: string, viewer: { orga: boolean; membershipId?: string }): Promise<BrState> {
    const g = await this.game(gameId);
    const rules = g?.rules ?? brRulesOf(null);
    const r = await this.row(gameId);
    const people = g ? await this.participants(gameId, Date.now()) : [];
    const out = new Set((r?.eliminated ?? []).map((e) => e.membershipId));
    const solo = rules.solo;
    const sides = brSides(people.map((p) => ({ ...p, eliminated: out.has(p.membershipId) })), solo);
    const outside = this.outside.get(gameId);
    const left = (id: string) => {
      const o = outside?.get(id);
      return o ? Math.max(0, rules.graceSec - o.ms / 1000) : null;
    };
    const me = viewer.membershipId
      ? { eliminated: out.has(viewer.membershipId), eliminateAt: left(viewer.membershipId) === null ? null : new Date(Date.now() + left(viewer.membershipId)! * 1000).toISOString() }
      : null;
    const s: BrState = {
      enabled: g?.on ?? false,
      rules,
      defaultCenter: g?.defaultCenter ?? null,
      grid: g?.grid ?? null,
      seed: r?.seed ?? null,
      playedMs: r?.playedMs ?? 0,
      running: g?.status === 'running' && !r?.victoryReason,
      sides: sides.sides,
      aliveSides: sides.alive.length,
      alivePlayers: people.filter((p) => !out.has(p.membershipId)).length,
      members: viewer.orga
        ? people.map((p) => {
            const e = r?.eliminated.find((x) => x.membershipId === p.membershipId);
            return { membershipId: p.membershipId, teamId: p.teamId, eliminatedAt: e?.at ?? null, reason: e?.reason ?? null, outsideLeftSec: e ? null : left(p.membershipId) };
          })
        : null,
      me,
      victory: r?.victoryReason
        ? { teamId: r.victoryTeamId, membershipId: r.victoryMembershipId, name: r.victoryName, reason: r.victoryReason as BrVictoryReason, at: r.victoryAt!.toISOString() }
        : null,
      at: new Date().toISOString(),
    };
    return viewer.orga ? s : forPlayers(s);
  }

  /** Orgas : l'état complet ; joueurs : sans la liste des participants. */
  private async emit(gameId: string, force = false): Promise<void> {
    if (!this.app.io) return;
    const orga = await this.state(gameId, { orga: true });
    const key = JSON.stringify([orga.enabled, orga.seed, orga.running, orga.aliveSides, orga.alivePlayers, orga.victory?.reason ?? null, orga.rules, orga.grid, orga.members?.map((m) => [m.eliminatedAt, m.outsideLeftSec === null ? null : Math.ceil(m.outsideLeftSec)])]);
    const prev = this.sent.get(gameId);
    const now = Date.now();
    if (!force && prev && prev.key === key && now - prev.at < REFRESH_MS) return;
    this.sent.set(gameId, { key, at: now });
    this.app.io.to(rooms.orga(gameId)).emit('br:update', { gameId, ...orga });
    this.app.io.to(rooms.game(gameId)).except(rooms.orga(gameId)).emit('br:update', { gameId, ...forPlayers(orga) });
  }

  /**
   * Règles ou mode changés par l'orga. Passage en solo ou retour en équipe : les
   * joueurs sont reconnectés pour recevoir une photo live refaite (coéquipiers
   * masqués ou rendus), comme après un changement d'équipe (D34).
   */
  async changed(gameId: string): Promise<void> {
    const g = await this.game(gameId);
    const solo = !!g?.on && g.rules.solo;
    if (solo !== soloGames.has(gameId)) {
      if (solo) soloGames.add(gameId);
      else soloGames.delete(gameId);
      this.app.io?.in(rooms.game(gameId)).except(rooms.orga(gameId)).disconnectSockets();
    }
    await this.emit(gameId, true);
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.exclusive(() => this.tickAll(now));
    } finally {
      this.ticking = false;
    }
  }

  private async tickAll(now: number): Promise<void> {
    const running = await this.db.select({ id: games.id, settings: games.settings }).from(games).where(eq(games.status, 'running'));
    const ids = new Set(running.map((g) => g.id));
    for (const id of [...this.last.keys()]) if (!ids.has(id)) this.last.delete(id);
    for (const g of running) {
      if (!modesOf(g.settings).includes('br')) continue;
      const info = await this.game(g.id);
      if (info) await this.step(g.id, info, now);
    }
  }

  private alertAll(gameId: string, message: string, now: number): void {
    this.app.io?.to(rooms.game(gameId)).emit('zone:alert', { zoneId: `br-${gameId}`, zoneName: 'Battle Royale', event: 'enter', message, at: new Date(now).toISOString() });
  }

  private warn(membershipId: string, outside: boolean, leftMs: number, graceSec: number, now: number): void {
    this.app.io?.to(rooms.player(membershipId)).emit('br:warning', { outside, eliminateAt: outside ? new Date(now + leftMs).toISOString() : null, graceSec });
  }

  private async step(gameId: string, g: GameInfo, now: number): Promise<void> {
    const prevAt = this.last.get(gameId);
    this.last.set(gameId, now);
    let r = await this.row(gameId);
    if (r?.victoryReason) return;
    const dt = prevAt === undefined ? 0 : Math.min(Math.max(0, now - prevAt), MAX_STEP_MS);
    if (!r) {
      // Premier pas de jeu : la graine fixe tous les cercles (ou l'ordre des carrés) de la partie.
      const seed = Math.floor(Math.random() * 2 ** 31);
      [r] = await this.db.insert(brState).values({ gameId, seed, playedMs: 0 }).onConflictDoNothing().returning();
      if (!r) return;
      await logEvent(this.app, { gameId, type: 'br_started', payload: { seed }, isKeyEvent: true, occurredAt: new Date(now) });
      this.alertAll(gameId, 'Battle Royale : la partie commence, restez dans la zone', now);
    }
    const playedMs = r.playedMs + dt;
    await this.db.update(brState).set({ playedMs }).where(eq(brState.gameId, gameId));
    const rules = g.rules;
    const zone = brZoneAt({ rules, defaultCenter: g.defaultCenter, grid: g.grid, seed: r.seed }, playedMs);

    // Annonces : changement à venir (une fois), puis changement fait.
    if (zone) {
      const next = zone.at.nextChangeMs;
      const shrinking = zone.kind === 'circle' && zone.at.shrinking;
      if (next !== null && !shrinking && next - playedMs <= rules.warnSec * 1000 && this.announced.get(gameId) !== next) {
        this.announced.set(gameId, next);
        const sec = Math.max(1, Math.round((next - playedMs) / 1000));
        this.alertAll(
          gameId,
          zone.kind === 'circle' ? `Battle Royale : la zone se resserre dans ${sec} s` : `Battle Royale : ${zone.at.next.join(', ')} se verrouillent dans ${sec} s`,
          now,
        );
      }
      const key = zone.kind === 'circle' ? `${zone.at.phase}:${zone.at.shrinking}` : String(zone.at.locked.length);
      const before = this.zoneKey.get(gameId);
      this.zoneKey.set(gameId, key);
      if (before !== undefined && before !== key) {
        if (zone.kind === 'circle' && zone.at.shrinking) this.alertAll(gameId, 'Battle Royale : la zone se resserre', now);
        else if (zone.kind === 'grid') this.alertAll(gameId, `Battle Royale : carrés verrouillés, ${zone.at.layout.cols * zone.at.layout.rows - zone.at.locked.length} encore ouverts`, now);
      }
    }

    const people = await this.participants(gameId, now);
    const eliminated = new Map(r.eliminated.map((e) => [e.membershipId, e]));
    const outside = this.outside.get(gameId) ?? new Map<string, { ms: number; warnedAt: number }>();
    this.outside.set(gameId, outside);
    const fresh: Array<{ p: Participant; reason: BrEliminationReason }> = [];
    for (const p of people) {
      if (eliminated.has(p.membershipId)) {
        // Un éliminé reste hors jeu : le serveur rétablit son statut s'il le change.
        if (p.status !== 'out') await this.setStatus(gameId, p, 'out', now);
        continue;
      }
      if (p.status === 'out') {
        fresh.push({ p, reason: 'declared' });
        continue;
      }
      if (!zone || !p.fresh || p.lon === null || p.lat === null) continue;
      const o = outside.get(p.membershipId);
      if (insideBrZone(zone, p.lon, p.lat)) {
        if (o) {
          outside.delete(p.membershipId);
          this.warn(p.membershipId, false, 0, rules.graceSec, now);
        }
        continue;
      }
      const ms = (o?.ms ?? 0) + dt;
      const left = rules.graceSec * 1000 - ms;
      if (left <= 0) {
        fresh.push({ p, reason: 'zone' });
        continue;
      }
      const warnedAt = !o || now - o.warnedAt >= WARN_AGAIN_MS ? now : o.warnedAt;
      outside.set(p.membershipId, { ms, warnedAt });
      if (warnedAt === now) this.warn(p.membershipId, true, left, rules.graceSec, now);
    }

    for (const { p, reason } of fresh) await this.eliminate(gameId, p, reason, now);
    const eliminatedNow = new Set([...eliminated.keys(), ...fresh.map((f) => f.p.membershipId)]);
    if (fresh.length) {
      const alive = people.filter((p) => !eliminatedNow.has(p.membershipId)).length;
      this.announce(gameId, rules, fresh.map((f) => f.p.name), alive, now);
    }

    const sides = brSides(people.map((p) => ({ ...p, eliminated: eliminatedNow.has(p.membershipId) })), rules.solo);
    if (sides.sides >= 2 && sides.alive.length <= 1) await this.decide(gameId, rules, sides.alive[0] ?? null, people, sides.alive.length ? 'last' : 'none', now);
    else await this.emit(gameId, fresh.length > 0);
  }

  /**
   * Annonce d'élimination à tous les joueurs (si l'orga l'a choisie), avec le nombre
   * encore en jeu s'il est affiché ; les orgas sont prévenus de toute façon (alerte nominative).
   */
  private announce(gameId: string, rules: BrRules, names: string[], alive: number, now: number): void {
    if (!rules.announceEliminations || !names.length) return;
    const who = names.length > 1 ? `${names.join(', ')} sont éliminés` : `${names[0]} est éliminé`;
    const message = `Battle Royale : ${who}${rules.showAlive ? `, ${alive} encore en jeu` : ''}`;
    this.app.io?.to(rooms.game(gameId)).except(rooms.orga(gameId)).emit('zone:alert', { zoneId: `br-${gameId}`, zoneName: 'Battle Royale', event: 'enter', message, at: new Date(now).toISOString() });
  }

  private async setStatus(gameId: string, p: { membershipId: string; teamId: string | null }, status: PlayerStatus, now: number): Promise<void> {
    await this.app.live.setStatus({ membershipId: p.membershipId, gameId, teamId: p.teamId }, status, now);
  }

  private async eliminate(gameId: string, p: Participant, reason: BrEliminationReason, now: number): Promise<void> {
    const entry = { membershipId: p.membershipId, at: new Date(now).toISOString(), reason };
    await this.db
      .update(brState)
      .set({ eliminated: sql`${brState.eliminated} || ${JSON.stringify([entry])}::jsonb` })
      .where(eq(brState.gameId, gameId));
    this.outside.get(gameId)?.delete(p.membershipId);
    await logEvent(this.app, {
      gameId,
      type: 'br_eliminated',
      payload: { membershipId: p.membershipId, teamId: p.teamId, name: p.name, reason },
      visibleToTeamIds: p.teamId ? [p.teamId] : null,
      isKeyEvent: true,
      occurredAt: new Date(now),
    });
    if (p.status !== 'out') await this.setStatus(gameId, p, 'out', now);
    this.warn(p.membershipId, false, 0, 0, now);
    const why = reason === 'zone' ? 'resté trop longtemps hors zone' : reason === 'orga' ? 'par l\'orga' : 'hors jeu';
    this.app.io?.to(rooms.player(p.membershipId)).emit('zone:alert', { zoneId: `br-${gameId}`, zoneName: 'Battle Royale', event: 'enter', message: `Battle Royale : vous êtes éliminé (${why})`, at: entry.at });
    this.app.io?.to(rooms.orga(gameId)).emit('zone:alert', { zoneId: `br-${gameId}`, zoneName: 'Battle Royale', event: 'enter', message: `Battle Royale : ${p.name} éliminé (${why})`, at: entry.at });
  }

  private async decide(gameId: string, rules: BrRules, winner: string | null, people: Participant[], reason: BrVictoryReason, now: number): Promise<void> {
    let teamId: string | null = null;
    let membershipId: string | null = null;
    let name: string | null = null;
    if (winner) {
      if (rules.solo) {
        const p = people.find((x) => x.membershipId === winner);
        membershipId = winner;
        teamId = p?.teamId ?? null;
        name = p?.name ?? null;
      } else {
        teamId = winner;
        const [t] = await this.db.select({ name: teams.name }).from(teams).where(eq(teams.id, winner));
        name = t?.name ?? null;
      }
    }
    const [won] = await this.db
      .update(brState)
      .set({ victoryTeamId: teamId, victoryMembershipId: membershipId, victoryName: name, victoryReason: reason, victoryAt: new Date(now) })
      .where(and(eq(brState.gameId, gameId), isNull(brState.victoryReason)))
      .returning();
    if (!won) return;
    const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
    await logEvent(this.app, { gameId, type: 'br_victory', payload: { teamId, membershipId, name, reason }, visibleToTeamIds: teamIds, isKeyEvent: true, occurredAt: new Date(now) });
    for (const p of this.outside.get(gameId)?.keys() ?? []) this.warn(p, false, 0, 0, now);
    this.outside.delete(gameId);
    this.alertAll(
      gameId,
      reason === 'last' ? `Battle Royale : victoire de ${name ?? '?'}` : reason === 'none' ? 'Battle Royale : plus personne en jeu, pas de vainqueur' : 'Battle Royale : fin de partie',
      now,
    );
    await this.emit(gameId, true);
    if (rules.onVictory === 'end' && reason !== 'ended') {
      const game = await loadGame(this.db, gameId);
      if (canTransition(game.status, 'ended')) await applyGameStatus(this.app, game, 'ended');
    }
  }

  /** Pause ou fin : le temps hors zone repart de zéro à la reprise ; la fin note le résultat. */
  async onStatus(gameId: string, to: GameStatus): Promise<void> {
    if (to === 'running') return;
    this.last.delete(gameId);
    for (const p of this.outside.get(gameId)?.keys() ?? []) this.warn(p, false, 0, 0, Date.now());
    this.outside.delete(gameId);
    if (to === 'ended') {
      const g = await this.game(gameId);
      const r = await this.row(gameId);
      if (g?.on && r && !r.victoryReason) await this.decide(gameId, g.rules, null, [], 'ended', Date.now());
    }
    await this.emit(gameId, true);
  }

  /** L'orga élimine un joueur (arbitrage). */
  eliminateByOrga(gameId: string, membershipId: string): Promise<BrState> {
    return this.exclusive(async () => {
      const r = await this.row(gameId);
      if (!r) throw new HttpError(409, 'CONFLICT', 'Le Battle Royale n\'a pas commencé.');
      if (r.victoryReason) throw new HttpError(409, 'CONFLICT', 'Battle Royale terminé : remettez-le à zéro d\'abord.');
      const p = (await this.participants(gameId, Date.now())).find((x) => x.membershipId === membershipId);
      if (!p) throw new HttpError(404, 'NOT_FOUND', 'Joueur inconnu dans cette partie.');
      if (!r.eliminated.some((e) => e.membershipId === membershipId)) {
        await this.eliminate(gameId, p, 'orga', Date.now());
        const g = await this.game(gameId);
        if (g) this.announce(gameId, g.rules, [p.name], (await this.state(gameId, { orga: true })).alivePlayers ?? 0, Date.now());
      }
      await this.emit(gameId, true);
      return this.state(gameId, { orga: true });
    });
  }

  /** L'orga remet un joueur en jeu (erreur d'arbitrage, GPS en défaut…). */
  revive(gameId: string, membershipId: string): Promise<BrState> {
    return this.exclusive(async () => {
      const r = await this.row(gameId);
      if (!r || !r.eliminated.some((e) => e.membershipId === membershipId)) throw new HttpError(404, 'NOT_FOUND', 'Ce joueur n\'est pas éliminé.');
      if (r.victoryReason) throw new HttpError(409, 'CONFLICT', 'Battle Royale terminé : remettez-le à zéro d\'abord.');
      await this.db
        .update(brState)
        .set({ eliminated: r.eliminated.filter((e) => e.membershipId !== membershipId) })
        .where(eq(brState.gameId, gameId));
      const p = (await this.participants(gameId, Date.now())).find((x) => x.membershipId === membershipId);
      if (p) {
        await this.setStatus(gameId, p, 'alive', Date.now());
        await logEvent(this.app, { gameId, type: 'br_revived', payload: { membershipId, teamId: p.teamId, name: p.name }, visibleToTeamIds: p.teamId ? [p.teamId] : null, isKeyEvent: true });
        this.app.io?.to(rooms.player(membershipId)).emit('zone:alert', { zoneId: `br-${gameId}`, zoneName: 'Battle Royale', event: 'enter', message: 'Battle Royale : l\'orga vous remet en jeu', at: new Date().toISOString() });
      }
      await this.emit(gameId, true);
      return this.state(gameId, { orga: true });
    });
  }

  /** Remise à zéro : nouvelle graine au prochain pas de jeu, plus d'éliminés ni de vainqueur. */
  reset(gameId: string): Promise<BrState> {
    return this.exclusive(async () => {
      const r = await this.row(gameId);
      await this.db.delete(brState).where(eq(brState.gameId, gameId));
      this.last.delete(gameId);
      for (const p of this.outside.get(gameId)?.keys() ?? []) this.warn(p, false, 0, 0, Date.now());
      this.outside.delete(gameId);
      this.announced.delete(gameId);
      this.zoneKey.delete(gameId);
      // Les éliminés reviennent en jeu.
      const people = await this.participants(gameId, Date.now());
      for (const e of r?.eliminated ?? []) {
        const p = people.find((x) => x.membershipId === e.membershipId);
        if (p && p.status === 'out') await this.setStatus(gameId, p, 'alive', Date.now());
      }
      await logEvent(this.app, { gameId, type: 'br_reset', payload: {}, isKeyEvent: true });
      await this.emit(gameId, true);
      return this.state(gameId, { orga: true });
    });
  }

}
