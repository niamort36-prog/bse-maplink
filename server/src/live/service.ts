import { and, desc, eq, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { cleanBacklog, isTeleport, positionBacklogSchema, positionInputSchema, type PlayerStatus, type PositionBacklog, type PositionInput } from '@bse/shared';
import { games, memberships, positionHistory, positions } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { memberAudience, rooms } from './rooms.js';
import { Presence } from './presence.js';
import { logEvent } from './journal.js';

/** Qui envoie : un membre d'une partie (session joueur). */
export interface Sender {
  membershipId: string;
  gameId: string;
  teamId: string | null;
}

/** On ignore les positions plus rapprochées que cela, même si le client insiste (§9 : limitation de débit). */
const MIN_INTERVAL_MS = 1_000;
/** États où l'on suit les positions ; l'historique (replay) n'est gardé qu'en jeu. */
const TRACKED = new Set(['open', 'running', 'paused']);
const RECORDED = new Set(['running', 'paused']);
const STATUS_TTL_MS = 5_000;

/**
 * Cœur du temps réel : positions et statuts, enregistrés puis diffusés
 * uniquement aux rooms autorisées. REST et Socket.IO passent tous deux ici
 * (API-first : aucun chemin réservé à l'app).
 */
export class LiveService {
  readonly presence = new Presence();
  private last = new Map<string, { lon: number; lat: number; at: number }>();
  /** Saut rejeté en attente de confirmation : si la position suivante le confirme, il était réel. */
  private suspect = new Map<string, { lon: number; lat: number; at: number }>();
  private gameStatus = new Map<string, { status: string; at: number }>();

  constructor(private readonly app: FastifyInstance) {}

  private async statusOf(gameId: string): Promise<string> {
    const cached = this.gameStatus.get(gameId);
    if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.status;
    const [row] = await this.app.db.select({ status: games.status }).from(games).where(eq(games.id, gameId));
    const status = row?.status ?? 'draft';
    this.gameStatus.set(gameId, { status, at: Date.now() });
    return status;
  }

  /** À appeler quand l'orga change le statut : diffuse et oublie le cache. */
  gameStatusChanged(gameId: string, status: string): void {
    this.gameStatus.set(gameId, { status, at: Date.now() });
    this.app.io.to(rooms.game(gameId)).to(rooms.orga(gameId)).emit('game:status', { gameId, status });
    this.app.bus.publish(gameId, 'game.status', { status });
  }

  /** Renvoie `false` si la position est ignorée (trop rapprochée), lève une erreur si elle est rejetée. */
  async recordPosition(sender: Sender, raw: PositionInput): Promise<boolean> {
    const input = positionInputSchema.parse(raw);
    const status = await this.statusOf(sender.gameId);
    if (!TRACKED.has(status)) throw new HttpError(409, 'GAME_NOT_JOINABLE', "La partie n'est pas en cours : position ignorée.");

    const now = Date.now();
    const prev = this.last.get(sender.membershipId) ?? (await this.loadLast(sender.membershipId));
    if (prev && now - prev.at < MIN_INTERVAL_MS) return false;
    const next = { lon: input.lon, lat: input.lat, at: now };

    const pending = this.suspect.get(sender.membershipId);
    // Un premier relevé faux (position par antenne, à plusieurs km) ne doit pas bloquer
    // le joueur indéfiniment : un saut confirmé par la position suivante est accepté.
    const confirmed = pending !== undefined && !isTeleport(pending, next);
    this.suspect.delete(sender.membershipId);
    if (prev && !confirmed && isTeleport(prev, next)) {
      this.suspect.set(sender.membershipId, next);
      // Détection d'anomalie (§9) : on garde l'ancienne position et on prévient l'orga.
      const message = 'Saut de position GPS invraisemblable ignoré.';
      await logEvent(this.app, {
        gameId: sender.gameId,
        type: 'gps_anomaly',
        payload: { membershipId: sender.membershipId, from: prev, to: next },
      });
      this.app.io.to(rooms.orga(sender.gameId)).emit('orga:alert', { type: 'gps_anomaly', message, membershipId: sender.membershipId });
      throw new HttpError(422, 'VALIDATION', message);
    }

    const recordedAt = new Date(now);
    const point = { type: 'Point', coordinates: [input.lon, input.lat] };
    await this.app.db
      .insert(positions)
      .values({ membershipId: sender.membershipId, gameId: sender.gameId, point, accuracy: input.accuracy, heading: input.heading, speed: input.speed, recordedAt })
      .onConflictDoUpdate({
        target: positions.membershipId,
        set: {
          point: sql`excluded.point`,
          accuracy: input.accuracy,
          heading: input.heading,
          speed: input.speed,
          recordedAt,
        },
      });
    if (RECORDED.has(status)) {
      await this.app.db.insert(positionHistory).values({
        gameId: sender.gameId,
        membershipId: sender.membershipId,
        lon: input.lon,
        lat: input.lat,
        accuracy: input.accuracy,
        heading: input.heading,
        recordedAt,
      });
    }
    this.last.set(sender.membershipId, next);

    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId)).emit('member:position', {
      membershipId: sender.membershipId,
      position: { lon: input.lon, lat: input.lat, accuracy: input.accuracy, heading: input.heading, recordedAt: recordedAt.toISOString() },
    });
    // Géofences (§3.3) : seulement en jeu. Une erreur ici ne doit pas faire perdre la position.
    if (status === 'running') {
      await this.app.zones.evaluate(sender.gameId, sender.membershipId, input.lon, input.lat, now).catch((err: unknown) => this.app.log.error(err));
    }
    return true;
  }

  async setStatus(sender: Sender, status: PlayerStatus): Promise<void> {
    await this.app.db.update(memberships).set({ status }).where(eq(memberships.id, sender.membershipId));
    await logEvent(this.app, {
      gameId: sender.gameId,
      type: 'player_status',
      payload: { membershipId: sender.membershipId, status },
      visibleToTeamIds: sender.teamId ? [sender.teamId] : null,
    });
    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId)).emit('member:status', { membershipId: sender.membershipId, status });
  }

  presenceChanged(sender: Sender, online: boolean): void {
    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId)).emit('member:presence', { membershipId: sender.membershipId, online });
  }

  forget(membershipId: string): void {
    this.last.delete(membershipId);
    this.suspect.delete(membershipId);
  }

  /**
   * Trace gardée pendant une coupure (§7) : versée à l'historique (replay),
   * jamais diffusée ni comptée comme position courante. Seulement en jeu.
   */
  async recordBacklog(sender: Sender, raw: PositionBacklog): Promise<number> {
    const { points } = positionBacklogSchema.parse(raw);
    if (points.length === 0) return 0;
    const status = await this.statusOf(sender.gameId);
    if (!RECORDED.has(status)) return 0;
    const first = Math.min(...points.map((p) => p.at));
    // Point d'ancrage : la dernière position enregistrée avant la coupure.
    const [anchor] = await this.app.db
      .select({ lon: positionHistory.lon, lat: positionHistory.lat, at: positionHistory.recordedAt })
      .from(positionHistory)
      .where(and(eq(positionHistory.membershipId, sender.membershipId), lt(positionHistory.recordedAt, new Date(first))))
      .orderBy(desc(positionHistory.recordedAt))
      .limit(1);
    const kept = cleanBacklog(points, anchor ? { lon: anchor.lon, lat: anchor.lat, at: anchor.at.getTime() } : null, Date.now());
    if (kept.length === 0) return 0;
    await this.app.db.insert(positionHistory).values(
      kept.map((p) => ({
        gameId: sender.gameId,
        membershipId: sender.membershipId,
        lon: p.lon,
        lat: p.lat,
        accuracy: p.accuracy,
        heading: p.heading,
        recordedAt: new Date(p.at),
        offline: true,
      })),
    );
    return kept.length;
  }

  private async loadLast(membershipId: string) {
    const [row] = await this.app.db
      .select({ lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})`, at: positions.recordedAt })
      .from(positions)
      .where(eq(positions.membershipId, membershipId));
    return row ? { lon: Number(row.lon), lat: Number(row.lat), at: row.at.getTime() } : null;
  }
}
