import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { PAIR_CODE_TTL_MS, type ChatActor, type CreateDrone, type Drone, type DroneSetup, type PairResult } from '@bse/shared';
import { drones, memberships, players } from '../db/schema.js';
import { forbidden, HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';
import { loadGame } from '../access/games.js';

type Row = typeof drones.$inferSelect & { ownerName: string | null };

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(18).toString('base64url');
/** Chemin MediaMTX d'un drone : `live/<clé de diffusion>`. */
export const streamPath = (streamKey: string) => `live/${streamKey}`;

/** Durée d'une adresse de lecture vidéo. */
const VIDEO_TTL_MS = 6 * 3600_000;
/** On n'écrit pas la position en base plus d'une fois par seconde. */
const WRITE_EVERY_MS = 1000;

/**
 * Drones (D65) : un membre relie son drone à son équipe. Le serveur garde les
 * secrets (clé de diffusion, code d'appairage, mot de passe MQTT) et ne diffuse
 * à l'équipe que la vue publique.
 */
export class DroneService {
  private lastWrite = new Map<string, number>();
  private poller: NodeJS.Timeout | null = null;

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private async rows(where: ReturnType<typeof and>): Promise<Row[]> {
    return this.db
      .select({ ...getColumns(), ownerName: players.nickname })
      .from(drones)
      .leftJoin(memberships, eq(memberships.id, drones.ownerMembershipId))
      .leftJoin(players, eq(players.id, memberships.playerId))
      .where(where);
  }

  private async row(id: string): Promise<Row | null> {
    const [r] = await this.rows(and(eq(drones.id, id), isNull(drones.deletedAt)));
    return r ?? null;
  }

  static view(r: Row): Drone {
    return {
      id: r.id,
      gameId: r.gameId,
      teamId: r.teamId,
      name: r.name,
      brand: r.brand as Drone['brand'],
      ownerMembershipId: r.ownerMembershipId,
      ownerName: r.ownerName ?? 'Orga',
      position:
        r.lon !== null && r.lat !== null && r.seenAt
          ? { lon: r.lon, lat: r.lat, altitude: r.altitude, heading: r.heading, seenAt: r.seenAt.toISOString() }
          : null,
      videoLive: r.videoLive,
      linked: r.linkSecretHash !== null,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private emit(r: Row) {
    const to = [rooms.orga(r.gameId), ...(r.teamId ? [rooms.team(r.teamId)] : [])];
    this.app.io.to(to).emit('drone:upserted', DroneService.view(r));
  }

  /** Drones visibles : ceux de son équipe ; tous pour l'orga. */
  async list(gameId: string, actor: ChatActor): Promise<Drone[]> {
    const all = await this.rows(and(eq(drones.gameId, gameId), isNull(drones.deletedAt)));
    return all.filter((r) => actor.kind === 'orga' || (actor.teamId !== null && r.teamId === actor.teamId)).map(DroneService.view);
  }

  async create(gameId: string, actor: ChatActor, input: CreateDrone): Promise<Drone> {
    if (actor.kind !== 'member' || !actor.teamId) throw forbidden('Un drone se relie à une équipe : rejoignez-en une.');
    const game = await loadGame(this.db, gameId);
    if (game.status === 'ended' || game.status === 'archived') throw new HttpError(409, 'GAME_ARCHIVED', 'Partie terminée.');
    const [created] = await this.db
      .insert(drones)
      .values({ gameId, teamId: actor.teamId, ownerMembershipId: actor.membershipId, name: input.name, brand: input.brand, streamKey: secret() })
      .returning({ id: drones.id });
    const r = (await this.row(created!.id))!;
    this.emit(r);
    return DroneService.view(r);
  }

  /** Le pilote (qui l'a ajouté) et l'orga règlent le drone ; les autres le regardent. */
  private async manageable(gameId: string, id: string, actor: ChatActor): Promise<Row> {
    const r = await this.row(id);
    if (!r || r.gameId !== gameId) throw notFound('Drone introuvable.');
    if (actor.kind === 'orga') return r;
    if (r.teamId !== actor.teamId) throw notFound('Drone introuvable.');
    if (r.ownerMembershipId !== actor.membershipId) throw forbidden('Seul le pilote règle ce drone.');
    return r;
  }

  async setup(gameId: string, id: string, actor: ChatActor, host: string): Promise<DroneSetup> {
    const r = await this.manageable(gameId, id, actor);
    const cfg = this.app.config;
    const rtmpServer = `rtmp://${host}:${cfg.RTMP_PUBLIC_PORT}/live`;
    return {
      drone: DroneService.view(r),
      rtmpServer,
      rtmpUrl: `${rtmpServer}/${r.streamKey}`,
      streamKey: r.streamKey,
      djiPilotReady: !!(cfg.DJI_APP_ID && cfg.DJI_APP_KEY && cfg.DJI_APP_LICENSE && cfg.MQTT_PORT),
    };
  }

  /** Code à 6 chiffres pour la radiocommande, valable 10 minutes. Un nouveau code remplace l'ancien. */
  async pairCode(gameId: string, id: string, actor: ChatActor): Promise<{ code: string; expiresAt: string }> {
    const r = await this.manageable(gameId, id, actor);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + PAIR_CODE_TTL_MS);
    await this.db.update(drones).set({ pairCodeHash: sha(`${code}`), pairCodeExpiresAt: expiresAt }).where(eq(drones.id, r.id));
    return { code, expiresAt: expiresAt.toISOString() };
  }

  /** Appairage depuis DJI Pilot 2 : le code devient un identifiant MQTT durable. */
  async pair(code: string, host: string): Promise<PairResult> {
    const [r] = await this.db
      .select({ id: drones.id, name: drones.name, gameId: drones.gameId })
      .from(drones)
      .where(and(eq(drones.pairCodeHash, sha(code)), gt(drones.pairCodeExpiresAt, new Date()), isNull(drones.deletedAt)));
    if (!r) throw notFound('Code inconnu ou expiré : générez-en un nouveau dans l\'app.');
    const password = secret();
    await this.db.update(drones).set({ linkSecretHash: sha(password), pairCodeHash: null, pairCodeExpiresAt: null }).where(eq(drones.id, r.id));
    const cfg = this.app.config;
    const row = (await this.row(r.id))!;
    this.emit(row);
    return {
      droneId: r.id,
      droneName: r.name,
      mqtt: { host: `${cfg.MQTT_PUBLIC_TLS ? 'ssl' : 'tcp'}://${host}:${cfg.MQTT_PUBLIC_PORT}`, username: r.id, password },
      dji: cfg.DJI_APP_ID && cfg.DJI_APP_KEY && cfg.DJI_APP_LICENSE ? { appId: cfg.DJI_APP_ID, appKey: cfg.DJI_APP_KEY, license: cfg.DJI_APP_LICENSE } : null,
      platformName: 'BSE MapLink',
      workspaceId: r.gameId,
    };
  }

  async remove(gameId: string, id: string, actor: ChatActor): Promise<void> {
    const r = await this.manageable(gameId, id, actor);
    await this.db.update(drones).set({ deletedAt: new Date() }).where(eq(drones.id, r.id));
    const to = [rooms.orga(r.gameId), ...(r.teamId ? [rooms.team(r.teamId)] : [])];
    this.app.io.to(to).emit('drone:removed', { id: r.id });
  }

  /** Identifiants MQTT d'une radiocommande appairée. */
  async checkLink(droneId: string, password: string): Promise<boolean> {
    if (!/^[0-9a-f-]{36}$/i.test(droneId)) return false;
    const [r] = await this.db.select({ hash: drones.linkSecretHash }).from(drones).where(and(eq(drones.id, droneId), isNull(drones.deletedAt)));
    if (!r?.hash) return false;
    const a = Buffer.from(r.hash);
    const b = Buffer.from(sha(password));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** Position reçue de la radiocommande : diffusée tout de suite, écrite au plus une fois par seconde. */
  async updatePosition(droneId: string, pos: { lon: number; lat: number; altitude: number | null; heading: number | null }): Promise<void> {
    const now = Date.now();
    if (now - (this.lastWrite.get(droneId) ?? 0) < WRITE_EVERY_MS) return;
    this.lastWrite.set(droneId, now);
    await this.db.update(drones).set({ ...pos, seenAt: new Date(now) }).where(eq(drones.id, droneId));
    const r = await this.row(droneId);
    if (r) this.emit(r);
  }

  /** Une diffusion RTMP n'est acceptée que sur la clé d'un drone d'une partie en cours. */
  async canPublish(path: string): Promise<boolean> {
    const m = /^live\/([\w-]{10,})$/.exec(path);
    if (!m) return false;
    const [r] = await this.db.select({ gameId: drones.gameId }).from(drones).where(and(eq(drones.streamKey, m[1]!), isNull(drones.deletedAt)));
    if (!r) return false;
    const game = await loadGame(this.db, r.gameId);
    return game.status !== 'ended' && game.status !== 'archived';
  }

  /* ---------- Lecture vidéo ---------- */

  private sign(payload: string) {
    return createHmac('sha256', `bse-video:${this.app.config.INVITE_SECRET}`).update(payload).digest('base64url').slice(0, 32);
  }

  /** Adresse HLS signée : le chemin porte le jeton, les segments relatifs le gardent. */
  async videoToken(gameId: string, id: string, actor: ChatActor): Promise<{ token: string; expiresAt: string }> {
    const r = await this.row(id);
    if (!r || r.gameId !== gameId || (actor.kind === 'member' && r.teamId !== actor.teamId)) throw notFound('Drone introuvable.');
    const exp = Date.now() + VIDEO_TTL_MS;
    const body = `${r.id}.${exp}`;
    return { token: `${body}.${this.sign(body)}`, expiresAt: new Date(exp).toISOString() };
  }

  /** Jeton de lecture → chemin MediaMTX, ou null s'il est faux, expiré ou le drone supprimé. */
  async pathForToken(token: string): Promise<string | null> {
    const [id, exp, sig] = token.split('.');
    if (!id || !exp || !sig || Number(exp) < Date.now()) return null;
    const expected = this.sign(`${id}.${exp}`);
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const r = await this.row(id);
    return r ? streamPath(r.streamKey) : null;
  }

  /* ---------- État des flux (MediaMTX) ---------- */

  /** Interroge MediaMTX : quels drones diffusent en ce moment. Silencieux s'il est absent (dev). */
  async pollVideo(): Promise<void> {
    let ready: Set<string>;
    try {
      const res = await fetch(`${this.app.config.MEDIAMTX_API_URL}/v3/paths/list?itemsPerPage=1000`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return;
      // `ready` jusqu'à MediaMTX 1.15, `available` ensuite.
      const body = (await res.json()) as { items?: Array<{ name: string; ready?: boolean; available?: boolean }> };
      ready = new Set((body.items ?? []).filter((p) => p.available ?? p.ready).map((p) => p.name));
    } catch {
      return;
    }
    const live = await this.rows(isNull(drones.deletedAt) as ReturnType<typeof and>);
    for (const r of live) {
      const isLive = ready.has(streamPath(r.streamKey));
      if (isLive === r.videoLive) continue;
      await this.db.update(drones).set({ videoLive: isLive }).where(eq(drones.id, r.id));
      this.emit({ ...r, videoLive: isLive });
    }
  }

  start() {
    this.poller = setInterval(() => void this.pollVideo().catch((err) => this.app.log.warn({ err }, 'drones : état vidéo')), 4000);
  }

  stop() {
    if (this.poller) clearInterval(this.poller);
    this.poller = null;
  }
}

function getColumns() {
  return {
    id: drones.id,
    gameId: drones.gameId,
    teamId: drones.teamId,
    ownerMembershipId: drones.ownerMembershipId,
    name: drones.name,
    brand: drones.brand,
    streamKey: drones.streamKey,
    pairCodeHash: drones.pairCodeHash,
    pairCodeExpiresAt: drones.pairCodeExpiresAt,
    linkSecretHash: drones.linkSecretHash,
    lon: drones.lon,
    lat: drones.lat,
    altitude: drones.altitude,
    heading: drones.heading,
    seenAt: drones.seenAt,
    videoLive: drones.videoLive,
    createdAt: drones.createdAt,
    deletedAt: drones.deletedAt,
  };
}
