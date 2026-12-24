import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  cleanBacklog,
  createMapObjectSchema,
  isTeleport,
  MESH_RELAY_MAX_AGE_MS,
  meshRelaySchema,
  type MeshRelay,
  positionBacklogSchema,
  positionInputSchema,
  type PlayerStatus,
  type PositionBacklog,
  type PositionInput,
} from '@bse/shared';
import { games, memberships, positionHistory, positions } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { memberAudience, rooms, visibleMarshal } from './rooms.js';
import { Presence } from './presence.js';
import { logEvent } from './journal.js';

/** Qui envoie : un membre d'une partie (session joueur). */
export interface Sender {
  membershipId: string;
  gameId: string;
  teamId: string | null;
  /** Marshall (D93) : ne déclenche aucune zone ; visible, sa position part à toute la partie. */
  marshal?: boolean;
  marshalVisible?: boolean;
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
  /** Relais Meshtastic déjà reçus (plusieurs joueurs entendent la même trame) : clé → heure de réception. */
  private relayed = new Map<string, number>();
  /** Heure du dernier statut appliqué par membre, pour qu'un vieux statut relayé n'écrase pas un plus récent. */
  private statusAt = new Map<string, number>();

  constructor(private readonly app: FastifyInstance) {}

  private async statusOf(gameId: string): Promise<string> {
    const cached = this.gameStatus.get(gameId);
    if (cached && Date.now() - cached.at < STATUS_TTL_MS) return cached.status;
    const [row] = await this.app.db.select({ status: games.status, kind: games.kind }).from(games).where(eq(games.id, gameId));
    // Sandbox (D125) : on prépare un plan, souvent de chez soi. Aucune position n'est acceptée ni gardée.
    const status = !row || row.kind === 'sandbox' ? 'draft' : row.status;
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

    await this.store(sender, status, input, now, false);
    return true;
  }

  /** Position courante : base, historique, diffusion à l'équipe et aux orgas, géofences. */
  private async store(sender: Sender, status: string, input: { lon: number; lat: number; accuracy?: number | null; heading?: number | null; speed?: number | null }, now: number, viaMesh: boolean) {
    const next = { lon: input.lon, lat: input.lat, at: now };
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
        offline: viaMesh,
      });
    }
    this.last.set(sender.membershipId, next);

    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId, visibleMarshal(sender))).emit('member:position', {
      membershipId: sender.membershipId,
      position: { lon: input.lon, lat: input.lat, accuracy: input.accuracy ?? null, heading: input.heading ?? null, recordedAt: recordedAt.toISOString() },
    });
    this.app.stances?.onPosition(sender.membershipId, input.lon, input.lat, input.accuracy ?? null, now);
    // Géofences (§3.3) : seulement en jeu. Une erreur ici ne doit pas faire perdre la position.
    if (status === 'running' && !sender.marshal) {
      await this.app.zones.evaluate(sender.gameId, sender.membershipId, input.lon, input.lat, now).catch((err: unknown) => this.app.log.error(err));
    }
  }

  /**
   * Relais Meshtastic (D73) : un joueur qui a du réseau reverse la position ou
   * le statut d'un équipier entendu à la radio. Même équipe seulement ; l'heure
   * est celle du relevé (bornée par l'heure du serveur). Plus récente que la
   * dernière connue, la position devient courante et part à l'équipe ; sinon
   * elle ne va qu'à l'historique (replay). Renvoie `false` si déjà reçue.
   */
  async recordRelayed(relayer: Sender, raw: unknown, now = Date.now()): Promise<boolean> {
    const input = meshRelaySchema.parse(raw);
    if (!relayer.teamId) throw new HttpError(403, 'FORBIDDEN', 'Vous n\'êtes dans aucune équipe.');
    const at = Math.min(input.at, now);
    if (now - at > MESH_RELAY_MAX_AGE_MS) throw new HttpError(409, 'MESH_STALE', 'Donnée radio trop ancienne.');
    const key =
      input.kind === 'position'
        ? `${input.membershipId}|p|${input.at}|${input.lon}|${input.lat}`
        : input.kind === 'status'
          ? `${input.membershipId}|s|${input.at}|${input.status}`
          : input.kind === 'message'
            ? `m|${input.id}`
            : `o|${input.object.id}`;
    if (this.relayed.has(key)) return false;
    this.relayed.set(key, now);
    try {
      return await this.applyRelay(relayer, input, at);
    } catch (err) {
      // Pas passée : un autre équipier qui l'a entendue doit pouvoir la reverser.
      this.relayed.delete(key);
      throw err;
    } finally {
      if (this.relayed.size > 5000) for (const [k, t] of this.relayed) if (now - t > MESH_RELAY_MAX_AGE_MS) this.relayed.delete(k);
    }
  }

  private async applyRelay(relayer: Sender, input: MeshRelay, at: number): Promise<boolean> {
    if (!relayer.teamId) return false;
    const [member] = await this.app.db
      .select({ id: memberships.id, unitId: memberships.unitId, level: memberships.level })
      .from(memberships)
      .where(and(eq(memberships.id, input.membershipId), eq(memberships.gameId, relayer.gameId), eq(memberships.teamId, relayer.teamId), isNull(memberships.removedAt)));
    if (!member) throw new HttpError(403, 'FORBIDDEN', 'Ce joueur n\'est pas de votre équipe.');
    const sender: Sender = { membershipId: input.membershipId, gameId: relayer.gameId, teamId: relayer.teamId };
    const status = await this.statusOf(sender.gameId);
    if (!TRACKED.has(status)) throw new HttpError(409, 'GAME_NOT_JOINABLE', "La partie n'est pas en cours : relais ignoré.");

    // Message et objet : créés au nom de l'auteur, avec l'identifiant qu'il leur a donné. Quand
    // son propre envoi arrivera au retour du réseau, il retombera sur le même (sans doublon).
    const author = { kind: 'member' as const, membershipId: input.membershipId, teamId: relayer.teamId, unitId: member.unitId, level: member.level };
    if (input.kind === 'message') {
      await this.app.chat.send(relayer.gameId, author, { id: input.id, channel: 'team', body: input.body, recipientMembershipId: null, teamId: null, position: input.position });
      return true;
    }
    if (input.kind === 'object') {
      const object = createMapObjectSchema.parse(input.object);
      // La radio ne porte que des objets partagés à toute l'équipe (la clé est celle de l'équipe).
      if (object.shareScope !== 'team' || object.kind === 'photo') throw new HttpError(400, 'VALIDATION', 'Seuls les objets partagés à l\'équipe passent par la radio.');
      await this.app.objects.create(relayer.gameId, author, null, object);
      return true;
    }
    if (input.kind === 'status') {
      if ((this.statusAt.get(sender.membershipId) ?? 0) >= at) return false;
      await this.setStatus(sender, input.status, at);
      return true;
    }
    const prev = this.last.get(sender.membershipId) ?? (await this.loadLast(sender.membershipId));
    const point = { lon: input.lon, lat: input.lat, accuracy: input.accuracy };
    if (prev && at <= prev.at) {
      // Plus vieille que ce qu'on sait déjà : seulement pour le replay.
      if (RECORDED.has(status)) {
        await this.app.db.insert(positionHistory).values({ gameId: sender.gameId, membershipId: sender.membershipId, ...point, recordedAt: new Date(at), offline: true });
      }
      return true;
    }
    if (prev && isTeleport(prev, { lon: input.lon, lat: input.lat, at })) throw new HttpError(422, 'VALIDATION', 'Saut de position GPS invraisemblable ignoré.');
    await this.store(sender, status, point, at, true);
    return true;
  }

  async setStatus(sender: Sender, status: PlayerStatus, at = Date.now()): Promise<void> {
    this.statusAt.set(sender.membershipId, at);
    await this.app.db.update(memberships).set({ status }).where(eq(memberships.id, sender.membershipId));
    await logEvent(this.app, {
      gameId: sender.gameId,
      type: 'player_status',
      payload: { membershipId: sender.membershipId, status },
      visibleToTeamIds: sender.teamId ? [sender.teamId] : null,
    });
    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId, visibleMarshal(sender))).emit('member:status', { membershipId: sender.membershipId, status });
  }

  presenceChanged(sender: Sender, online: boolean): void {
    this.app.io.to(memberAudience(sender.gameId, sender.teamId, sender.membershipId, visibleMarshal(sender))).emit('member:presence', { membershipId: sender.membershipId, online });
  }

  forget(membershipId: string): void {
    this.last.delete(membershipId);
    this.suspect.delete(membershipId);
    this.statusAt.delete(membershipId);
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
