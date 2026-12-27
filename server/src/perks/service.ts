import { and, count, desc, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  activationRefusal,
  circlesOverlap,
  distanceMeters,
  FLAG_PERKS,
  isQuickMessage,
  JAMMABLE_PERKS,
  jammedBy,
  mapJammedAt,
  perkAudienceTeams,
  perkParams,
  perkPhase,
  perkRadius,
  perkTiming,
  PERK_REGISTRY,
  readyAt,
  STALE_AFTER_MS,
  type ActivationRefusal,
  type ErrorCode,
  type PerkActivation,
  type PerkGrant,
  type PerkGrantInput,
  type PerkId,
  type RevealedMember,
} from '@bse/shared';
import { flags, games, memberships, perkActivations, perkGrants, players, positions, teams } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { quickMessagesOf } from '../access/games.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

type ActivationRow = typeof perkActivations.$inferSelect;
type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };

const REFUSALS: Record<ActivationRefusal, [number, ErrorCode, string]> = {
  LEVEL: [403, 'PERK_LEVEL', 'Votre grade ne permet pas de lancer ce perk.'],
  QUOTA: [409, 'PERK_QUOTA', 'Plus aucune utilisation disponible pour ce perk.'],
  COOLDOWN: [409, 'PERK_COOLDOWN', 'Perk en rechargement : réessayez plus tard.'],
};

export function toActivation(r: ActivationRow, showLauncher: boolean): PerkActivation {
  return {
    id: r.id,
    gameId: r.gameId,
    perkId: r.perkId as PerkId,
    teamId: r.teamId,
    launchedBy: showLauncher ? r.launchedBy : null,
    center: [r.lon, r.lat],
    radius: r.radius,
    params: r.params,
    flagId: r.flagId,
    createdAt: r.createdAt.toISOString(),
    startsAt: r.startsAt.toISOString(),
    endsAt: r.endsAt.toISOString(),
    neutralizedAt: r.neutralizedAt?.toISOString() ?? null,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
  };
}

const TICK_MS = 1_000;

/**
 * Moteur de perks (§5). Lancement contrôlé ici (grade, quota, cooldown), puis
 * une boucle d'une seconde applique les effets :
 * - brouillage des drones ;
 * - révélation des ennemis dans le cercle d'un drone, ou partout pendant le
 *   passage d'un satellite (jamais brouillé), envoyée à la seule équipe lanceuse ;
 * - carte brouillée des adversaires présents dans un brouilleur réglé pour
 *   (option `jamMap`, D61) : le serveur décide qui est brouillé, le client
 *   masque sa carte et affiche les parasites.
 *
 * Un obus IEM de BravoSierraMortar (D171) agit comme un brouilleur, mais sur
 * tout le monde : ni équipe lanceuse, ni alliés épargnés.
 */
export class PerkService {
  private timer: NodeJS.Timeout | null = null;
  /** Activations en cours connues de la boucle, pour annoncer leur fin. */
  private live = new Map<string, ActivationRow>();
  private lastReveal = new Map<string, number>();
  /** Membres dont la carte est brouillée, et jusqu'à quand. */
  private mapJammed = new Map<string, number>();
  /** Un lancement à la fois par équipe et par perk : pas de double tap qui passerait le quota. */
  private locks = new Set<string>();
  private ticking = false;
  /** Alarmes de drapeau (D71) : ennemis déjà signalés dans chaque cercle, pour ne prévenir qu'à l'entrée. */
  private alarmPresent = new Map<string, Set<string>>();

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

  private async teamIds(gameId: string): Promise<string[]> {
    return (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
  }

  /* ---------- Dotations ---------- */

  async grants(gameId: string, viewer: Viewer, now = Date.now()): Promise<PerkGrant[]> {
    if (viewer.kind === 'member' && !viewer.teamId) return [];
    const rows = await this.db
      .select()
      .from(perkGrants)
      .where(and(eq(perkGrants.gameId, gameId), viewer.kind === 'member' ? eq(perkGrants.teamId, viewer.teamId!) : undefined));
    // Économie de perks (D88) : les grades qui dépensent remplacent ceux de la dotation.
    const economy = await this.app.command.rules(gameId);
    const out: PerkGrant[] = [];
    for (const g of rows) {
      const { used, lastAt } = await this.usage(g.teamId, g.perkId);
      const ready = readyAt(g.cooldownSec, lastAt, now);
      out.push({
        id: g.id,
        gameId: g.gameId,
        teamId: g.teamId,
        perkId: g.perkId as PerkId,
        uses: g.uses,
        allowedLevels: economy.enabled ? economy.spendLevels : g.allowedLevels,
        cooldownSec: g.cooldownSec,
        params: perkParams(g.perkId as PerkId, g.params) as Record<string, unknown>,
        used,
        readyAt: ready ? new Date(ready).toISOString() : null,
      });
    }
    return out.sort((a, b) => a.teamId.localeCompare(b.teamId) || a.perkId.localeCompare(b.perkId));
  }

  private async usage(teamId: string, perkId: string) {
    const [c] = await this.db.select({ n: count() }).from(perkActivations).where(and(eq(perkActivations.teamId, teamId), eq(perkActivations.perkId, perkId)));
    const [last] = await this.db
      .select({ at: perkActivations.createdAt })
      .from(perkActivations)
      .where(and(eq(perkActivations.teamId, teamId), eq(perkActivations.perkId, perkId)))
      .orderBy(desc(perkActivations.createdAt))
      .limit(1);
    return { used: Number(c?.n ?? 0), lastAt: last ? last.at.getTime() : null };
  }

  private grantsChanged(gameId: string, teamId: string) {
    this.app.io.to([rooms.team(teamId), rooms.orga(gameId)]).emit('perk:grants', { teamId });
  }

  async putGrant(gameId: string, teamId: string, perkId: PerkId, input: Required<Omit<PerkGrantInput, 'params'>> & { params: Record<string, unknown> }): Promise<void> {
    const [team] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, teamId), eq(teams.gameId, gameId)));
    if (!team) throw notFound('Équipe introuvable.');
    const parsed = PERK_REGISTRY[perkId].params.safeParse(input.params);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION', 'Réglages du perk invalides.');
    const params = parsed.data as Record<string, unknown>;
    if (perkId === 'drone') {
      const known = new Set(await this.teamIds(gameId));
      if (perkParams('drone', params).iconVisibility.teamIds.some((id) => !known.has(id))) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    }
    const values = { uses: input.uses, allowedLevels: input.allowedLevels, cooldownSec: input.cooldownSec, params, updatedAt: new Date() };
    await this.db
      .insert(perkGrants)
      .values({ gameId, teamId, perkId, ...values })
      .onConflictDoUpdate({ target: [perkGrants.teamId, perkGrants.perkId], set: values });
    this.grantsChanged(gameId, teamId);
  }

  async deleteGrant(gameId: string, teamId: string, perkId: PerkId): Promise<void> {
    await this.db.delete(perkGrants).where(and(eq(perkGrants.gameId, gameId), eq(perkGrants.teamId, teamId), eq(perkGrants.perkId, perkId)));
    this.grantsChanged(gameId, teamId);
  }

  /* ---------- Activations ---------- */

  /** Perks en cours visibles par l'appelant. */
  async activations(gameId: string, viewer: Viewer, now = Date.now()): Promise<PerkActivation[]> {
    const rows = await this.db
      .select()
      .from(perkActivations)
      .where(and(eq(perkActivations.gameId, gameId), gt(perkActivations.endsAt, new Date(now)), isNull(perkActivations.cancelledAt)))
      .orderBy(perkActivations.createdAt);
    if (viewer.kind === 'orga') return rows.map((r) => toActivation(r, true));
    const all = await this.teamIds(gameId);
    return rows
      .filter((r) => viewer.teamId !== null && perkAudienceTeams({ perkId: r.perkId as PerkId, teamId: r.teamId, params: r.params }, all).includes(viewer.teamId))
      .map((r) => toActivation(r, r.teamId === viewer.teamId));
  }

  /** Envoie l'état d'un perk à tous ceux qui le voient (le lanceur n'est nommé qu'à son équipe). */
  private async broadcast(r: ActivationRow) {
    const audience = perkAudienceTeams({ perkId: r.perkId as PerkId, teamId: r.teamId, params: r.params }, await this.teamIds(r.gameId));
    this.app.io.to([rooms.orga(r.gameId), rooms.team(r.teamId)]).emit('perk:upserted', toActivation(r, true));
    const others = audience.filter((t) => t !== r.teamId).map(rooms.team);
    if (others.length) this.app.io.to(others).except(rooms.orga(r.gameId)).emit('perk:upserted', toActivation(r, false));
  }

  async activate(
    gameId: string,
    actor: { membershipId: string; teamId: string | null; level: number },
    perkId: PerkId,
    target: [number, number],
    now = Date.now(),
    flagId?: string,
  ): Promise<PerkActivation> {
    let center = target;
    const [game] = await this.db.select({ status: games.status }).from(games).where(eq(games.id, gameId));
    if (game?.status !== 'running') throw new HttpError(409, 'GAME_NOT_RUNNING', 'La partie n\'est pas en cours.');
    if (!actor.teamId) throw new HttpError(403, 'PERK_LEVEL', 'Vous n\'êtes dans aucune équipe.');
    const key = `${actor.teamId}:${perkId}`;
    if (this.locks.has(key)) throw new HttpError(409, 'PERK_COOLDOWN', 'Lancement déjà en cours.');
    this.locks.add(key);
    try {
      const [grant] = await this.db.select().from(perkGrants).where(and(eq(perkGrants.teamId, actor.teamId), eq(perkGrants.perkId, perkId)));
      if (!grant) throw notFound('Perk non accordé à votre équipe.');
      const { used, lastAt } = await this.usage(actor.teamId, perkId);
      // Économie de perks (D88) : ce sont les grades qui dépensent qui lancent, et le perk a un prix.
      const economy = await this.app.command.rules(gameId);
      const cost = economy.enabled ? (economy.costs[perkId] ?? 0) : null;
      const refusal = activationRefusal(economy.enabled ? { ...grant, allowedLevels: economy.spendLevels } : grant, actor.level, used, lastAt, now);
      if (refusal) throw new HttpError(...REFUSALS[refusal]);
      // Perks de drapeau (D71) : posés sur un drapeau que l'équipe tient, pas sur un point libre.
      let onFlag: string | null = null;
      if (FLAG_PERKS.includes(perkId)) {
        if (!flagId) throw new HttpError(400, 'VALIDATION', 'Choisissez un drapeau de votre équipe.');
        const flag = await this.app.flags.ownedFlag(gameId, flagId, actor.teamId);
        onFlag = flag.id;
        center = [flag.lon, flag.lat];
      }

      const params = perkParams(perkId, grant.params) as Record<string, unknown>;
      const { arrivalSec: arrival, durationSec: duration } = perkTiming(perkId, params);
      const startsAt = new Date(now + arrival * 1000);
      const [who] = await this.db
        .select({ name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
        .from(memberships)
        .innerJoin(players, eq(players.id, memberships.playerId))
        .where(eq(memberships.id, actor.membershipId));
      let balance: number | null = null;
      const [row] = await this.db.transaction(async (tx) => {
        if (cost !== null) {
          balance = await this.app.command.spend(tx, gameId, actor.teamId!, cost, perkId, now);
          if (balance === null) throw new HttpError(409, 'PERK_POINTS', 'Pas assez de points de commandement pour ce perk.');
        }
        return tx
        .insert(perkActivations)
        .values({
          gameId,
          perkId,
          teamId: actor.teamId!,
          membershipId: actor.membershipId,
          launchedBy: who?.name ?? '?',
          lon: center[0],
          lat: center[1],
          radius: perkRadius(perkId, params),
          params,
          flagId: onFlag,
          createdAt: new Date(now),
          startsAt,
          endsAt: new Date(startsAt.getTime() + duration * 1000),
        })
        .returning();
      });
      if (cost !== null && balance !== null) await this.app.command.spent(gameId, actor.teamId, cost, perkId, balance, now);
      await logEvent(this.app, {
        gameId,
        type: 'perk_activated',
        payload: { activationId: row!.id, perkId, teamId: actor.teamId, membershipId: actor.membershipId, center, ...(onFlag ? { flagId: onFlag } : {}) },
        visibleToTeamIds: [actor.teamId],
        isKeyEvent: true,
      });
      this.live.set(row!.id, row!);
      await this.broadcast(row!);
      this.grantsChanged(gameId, actor.teamId);
      return toActivation(row!, true);
    } finally {
      this.locks.delete(key);
    }
  }

  async cancel(gameId: string, id: string): Promise<void> {
    const [row] = await this.db
      .update(perkActivations)
      .set({ cancelledAt: new Date() })
      .where(and(eq(perkActivations.id, id), eq(perkActivations.gameId, gameId), isNull(perkActivations.cancelledAt)))
      .returning();
    if (!row) throw notFound('Perk introuvable.');
    await logEvent(this.app, { gameId, type: 'perk_cancelled', payload: { activationId: id, perkId: row.perkId, teamId: row.teamId } });
    this.end(row);
    await this.broadcast(row);
  }

  private end(row: ActivationRow) {
    this.live.delete(row.id);
    this.lastReveal.delete(row.id);
    this.alarmPresent.delete(row.id);
    if (row.perkId === 'drone' || row.perkId === 'satellite') this.app.io.to(rooms.team(row.teamId)).emit('perk:reveal', { activationId: row.id, members: [] });
  }

  /** Un membre est-il dans un brouillage adverse qui coupe le chat ? (§5.2, option orga) */
  async chatJammed(gameId: string, membershipId: string, teamId: string | null, now = Date.now()): Promise<boolean> {
    const jammers = [...this.live.values()].filter(
      (r) => r.gameId === gameId && r.perkId === 'jammer' && r.teamId !== teamId && !r.cancelledAt && r.startsAt.getTime() <= now && r.endsAt.getTime() > now && perkParams('jammer', r.params).disruptChat,
    );
    const pulses = this.app.mortars.activePulses(now).filter((p) => p.gameId === gameId && p.disruptChat);
    if (jammers.length === 0 && pulses.length === 0) return false;
    const [pos] = await this.db
      .select({ lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})` })
      .from(positions)
      .where(eq(positions.membershipId, membershipId));
    if (!pos) return false;
    const me = { teamId: teamId ?? '', center: [Number(pos.lon), Number(pos.lat)] as [number, number], radius: 0 };
    return pulses.some((p) => circlesOverlap(me, p)) || jammers.some((j) => jammedBy(me, [{ teamId: j.teamId, center: [j.lon, j.lat], radius: j.radius }]) !== null);
  }

  /**
   * Interception radio (D84) : un message rapide envoyé depuis le cercle d'une
   * interception adverse active est recopié à l'équipe lanceuse (texte et heure,
   * ni l'auteur ni sa position). Appelé par le chat après l'envoi.
   */
  async intercept(gameId: string, teamId: string | null, membershipId: string, body: string, now = Date.now()): Promise<void> {
    const active = [...this.live.values()].filter(
      (r) => r.gameId === gameId && r.perkId === 'radioIntercept' && r.teamId !== teamId && !r.cancelledAt && !r.neutralizedAt && r.startsAt.getTime() <= now && r.endsAt.getTime() > now,
    );
    if (active.length === 0) return;
    const [game] = await this.db.select({ settings: games.settings }).from(games).where(eq(games.id, gameId));
    if (!game || !isQuickMessage(body, quickMessagesOf(game.settings))) return;
    const [pos] = await this.db
      .select({ lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})`, recordedAt: positions.recordedAt })
      .from(positions)
      .where(eq(positions.membershipId, membershipId));
    if (!pos || now - pos.recordedAt.getTime() > STALE_AFTER_MS) return;
    const at = new Date(now).toISOString();
    for (const r of active) {
      if (distanceMeters({ lon: Number(pos.lon), lat: Number(pos.lat) }, { lon: r.lon, lat: r.lat }) > r.radius) continue;
      const payload = { activationId: r.id, body: body.trim(), at };
      this.app.io.to(rooms.team(r.teamId)).emit('perk:intercept', payload);
      await logEvent(this.app, { gameId, type: 'perk_intercept', payload: { ...payload, teamId: r.teamId }, visibleToTeamIds: [r.teamId] });
    }
  }

  /** Fin du brouillage de la carte d'un membre, ou null s'il n'est pas brouillé (D61). */
  mapJammedUntil(membershipId: string, now = Date.now()): string | null {
    const until = this.mapJammed.get(membershipId);
    return until && until > now ? new Date(until).toISOString() : null;
  }

  /** Qui a la carte brouillée maintenant ; chacun est prévenu quand son état change. */
  private async updateMapJamming(jammers: ActivationRow[], now: number) {
    const active = jammers.filter((j) => perkParams('jammer', j.params).jamMap);
    const pulses = this.app.mortars.activePulses(now).filter((p) => p.jamMap);
    const next = new Map<string, number>();
    if (active.length || pulses.length) {
      const gameIds = [...new Set([...active, ...pulses].map((j) => j.gameId))];
      const rows = await this.db
        .select({ membershipId: memberships.id, gameId: positions.gameId, teamId: memberships.teamId, lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})` })
        .from(positions)
        .innerJoin(memberships, eq(memberships.id, positions.membershipId))
        .where(and(inArray(positions.gameId, gameIds), isNull(memberships.removedAt), sql`${memberships.teamId} is not null`));
      for (const p of rows) {
        const inGame = active.filter((j) => j.gameId === p.gameId).map((j) => ({ teamId: j.teamId, center: [j.lon, j.lat] as [number, number], radius: j.radius, params: j.params, row: j }));
        const jam = mapJammedAt(p.teamId!, [Number(p.lon), Number(p.lat)], inGame);
        if (jam) next.set(p.membershipId, Math.max(next.get(p.membershipId) ?? 0, jam.row.endsAt.getTime()));
        for (const e of pulses) {
          if (e.gameId === p.gameId && circlesOverlap({ center: [Number(p.lon), Number(p.lat)], radius: 0 }, e)) next.set(p.membershipId, Math.max(next.get(p.membershipId) ?? 0, e.endsAt));
        }
      }
    }
    for (const [id, until] of next) {
      if (this.mapJammed.get(id) !== until) this.app.io.to(rooms.player(id)).emit('perk:mapJammed', { until: new Date(until).toISOString() });
    }
    for (const id of this.mapJammed.keys()) {
      if (!next.has(id)) this.app.io.to(rooms.player(id)).emit('perk:mapJammed', { until: null });
    }
    this.mapJammed = next;
  }

  /* ---------- Boucle d'effets ---------- */

  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rows = await this.db
        .select()
        .from(perkActivations)
        .where(and(gt(perkActivations.endsAt, new Date(now)), isNull(perkActivations.cancelledAt), lte(perkActivations.createdAt, new Date(now))));
      const current = new Set(rows.map((r) => r.id));
      for (const [id, old] of this.live) {
        if (!current.has(id)) {
          this.end(old);
          // La fin se lit dans endsAt : un dernier envoi suffit aux clients pour retirer le perk.
          await this.broadcast(old);
        }
      }
      for (const r of rows) this.live.set(r.id, r);

      const jammers = rows.filter((r) => r.perkId === 'jammer' && r.startsAt.getTime() <= now);
      await this.updateMapJamming(jammers, now);
      const pulses = this.app.mortars.activePulses(now).filter((p) => p.jamPerks);
      // Satellite : toute la carte, aucun brouilleur n'y peut rien.
      for (const sat of rows.filter((r) => r.perkId === 'satellite' && r.startsAt.getTime() <= now)) {
        const last = this.lastReveal.get(sat.id);
        if (last !== undefined && now - last < perkParams('satellite', sat.params).refreshSec * 1000) continue;
        this.lastReveal.set(sat.id, now);
        await this.reveal(sat, now);
      }
      const circle = (r: ActivationRow) => ({ teamId: r.teamId, center: [r.lon, r.lat] as [number, number], radius: r.radius, row: r });
      for (const drone of rows.filter((r) => JAMMABLE_PERKS.includes(r.perkId as PerkId))) {
        const phase = perkPhase({ startsAt: drone.startsAt.toISOString(), endsAt: drone.endsAt.toISOString(), neutralizedAt: drone.neutralizedAt?.toISOString() ?? null, cancelledAt: null }, now);
        if (phase !== 'active') continue;
        // Brouilleur adverse sur la zone : drone, verrou et alarme de drapeau tombent (D71).
        const jam = jammedBy(circle(drone), jammers.filter((j) => j.gameId === drone.gameId).map(circle));
        const pulse = pulses.find((p) => p.gameId === drone.gameId && circlesOverlap(circle(drone), p));
        if (jam || pulse) {
          await this.neutralize(drone, jam ? { id: jam.row.id, notify: perkParams('jammer', jam.row.params).notifyDroneOwner } : { id: pulse!.id, notify: true }, now);
          continue;
        }
        if (drone.perkId === 'flagAlarm') {
          await this.watchFlag(drone, now);
          continue;
        }
        if (drone.perkId !== 'drone') continue;
        const last = this.lastReveal.get(drone.id);
        if (last !== undefined && now - last < perkParams('drone', drone.params).refreshSec * 1000) continue;
        this.lastReveal.set(drone.id, now);
        await this.reveal(drone, now);
      }
    } finally {
      this.ticking = false;
    }
  }

  private async neutralize(drone: ActivationRow, jammer: { id: string; notify: boolean }, now: number) {
    const [row] = await this.db.update(perkActivations).set({ neutralizedAt: new Date(now) }).where(eq(perkActivations.id, drone.id)).returning();
    this.live.set(row!.id, row!);
    this.alarmPresent.delete(drone.id);
    if (drone.perkId === 'drone') this.app.io.to(rooms.team(drone.teamId)).emit('perk:reveal', { activationId: drone.id, members: [] });
    await logEvent(this.app, {
      gameId: drone.gameId,
      type: 'perk_neutralized',
      payload: { activationId: drone.id, perkId: drone.perkId, jammerId: jammer.id, teamId: drone.teamId, ...(drone.flagId ? { flagId: drone.flagId } : {}) },
      isKeyEvent: true,
    });
    if (jammer.notify && drone.membershipId) {
      this.app.io.to(rooms.player(drone.membershipId)).emit('perk:jammed', { activationId: drone.id });
    }
    await this.broadcast(row!);
  }

  /**
   * Alarme de drapeau (D71) : l'équipe est prévenue quand un ennemi entre dans
   * le cercle (position fraîche). Un seul message par entrée, pas à chaque seconde.
   */
  private async watchFlag(alarm: ActivationRow, now: number) {
    const center = sql`ST_SetSRID(ST_MakePoint(${alarm.lon}, ${alarm.lat}), 4326)::geography`;
    const rows = await this.db
      .select({ membershipId: memberships.id })
      .from(positions)
      .innerJoin(memberships, eq(memberships.id, positions.membershipId))
      .where(
        and(
          eq(positions.gameId, alarm.gameId),
          isNull(memberships.removedAt),
          sql`${memberships.teamId} is not null and ${memberships.teamId} <> ${alarm.teamId}`,
          gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
          sql`ST_DWithin(${positions.point}::geography, ${center}, ${alarm.radius})`,
        ),
      );
    const inside = new Set(rows.map((r) => r.membershipId));
    const before = this.alarmPresent.get(alarm.id) ?? new Set<string>();
    const entered = [...inside].filter((id) => !before.has(id));
    this.alarmPresent.set(alarm.id, inside);
    if (entered.length === 0) return;
    const [flag] = alarm.flagId ? await this.db.select({ name: flags.name }).from(flags).where(eq(flags.id, alarm.flagId)) : [];
    const payload = { activationId: alarm.id, flagId: alarm.flagId, flagName: flag?.name ?? '', count: inside.size, at: new Date(now).toISOString() };
    this.app.io.to(rooms.team(alarm.teamId)).emit('flag:alarm', payload);
    await logEvent(this.app, { gameId: alarm.gameId, type: 'flag_alarm', payload: { ...payload, teamId: alarm.teamId, entered }, visibleToTeamIds: [alarm.teamId] });
  }

  /**
   * Ennemis dans le cercle du drone (partout pour un satellite), position
   * fraîche : envoyés à la seule équipe lanceuse (les orgas voient déjà tout).
   */
  private async reveal(drone: ActivationRow, now: number) {
    const center = sql`ST_SetSRID(ST_MakePoint(${drone.lon}, ${drone.lat}), 4326)::geography`;
    const rows = await this.db
      .select({
        membershipId: memberships.id,
        teamId: memberships.teamId,
        individualRole: players.individualRole,
        lon: sql<number>`ST_X(${positions.point})`,
        lat: sql<number>`ST_Y(${positions.point})`,
        recordedAt: positions.recordedAt,
      })
      .from(positions)
      .innerJoin(memberships, eq(memberships.id, positions.membershipId))
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(
        and(
          eq(positions.gameId, drone.gameId),
          isNull(memberships.removedAt),
          sql`${memberships.teamId} is not null and ${memberships.teamId} <> ${drone.teamId}`,
          gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
          drone.perkId === 'satellite' ? undefined : sql`ST_DWithin(${positions.point}::geography, ${center}, ${drone.radius})`,
        ),
      );
    const members: RevealedMember[] = rows.map((r) => ({
      membershipId: r.membershipId,
      teamId: r.teamId!,
      individualRole: r.individualRole as RevealedMember['individualRole'],
      lon: Number(r.lon),
      lat: Number(r.lat),
      recordedAt: r.recordedAt.toISOString(),
    }));
    this.app.io.to(rooms.team(drone.teamId)).emit('perk:reveal', { activationId: drone.id, members });
  }
}
