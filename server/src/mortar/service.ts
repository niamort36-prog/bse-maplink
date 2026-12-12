import { and, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  BSM_TEAMS,
  bsmShotSchema,
  impactAtMs,
  impactRadius,
  isStaleShot,
  mortarLinkOf,
  type BsmTeam,
  type MortarLink,
  type MortarShot,
  type MortarState,
} from '@bse/shared';
import { games, memberships, mortarPositions, mortarShots, players, positions, teams } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

const TICK_MS = 1_000;
/** Lecture de la session BSM au plus toutes les… */
const POLL_MS = 1_500;
const FETCH_TIMEOUT_MS = 5_000;
/** Derniers tirs lus à chaque passage. */
const SHOTS_WINDOW = 25;
/** Un impact reste affiché (et renvoyé) tant de temps. */
const SHOW_MS = 10 * 60_000;
/** Position plus vieille : le joueur n'est pas compté dans la zone d'impact. */
const STALE_AFTER_MS = 60_000;
/** Statuts suivis : on montre les mortiers dès l'ouverture, on ne tire qu'en jeu. */
const LINKED_STATUSES = ['open', 'running', 'paused'] as const;

type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };
type ShotRow = typeof mortarShots.$inferSelect;

/** Lecture REST de la base de BSM (remplaçable en test). */
export type BsmFetch = (path: string) => Promise<unknown>;

/**
 * Connecteur BravoSierraMortar (D79). Le serveur lit la session BSM liée à la
 * partie (positions des mortiers, tirs), garde chaque tir une seule fois,
 * montre la trajectoire à l'équipe qui tire et l'impact à tous, et prévient à
 * l'heure de l'impact chaque joueur dont la position est dans la zone.
 */
export class MortarService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private lastPoll = new Map<string, number>();
  private sync = new Map<string, { at: string | null; error: string | null }>();
  fetchBsm: BsmFetch;

  constructor(
    private readonly app: FastifyInstance,
    fetcher?: BsmFetch,
  ) {
    this.fetchBsm = fetcher ?? ((path) => this.defaultFetch(path));
  }

  private get db() {
    return this.app.db;
  }

  private async defaultFetch(path: string): Promise<unknown> {
    const base = this.app.config.BSM_DB_URL.replace(/\/$/, '');
    if (!base) throw new Error('Connecteur BSM coupé (BSM_DB_URL vide).');
    const res = await fetch(`${base}/${path}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`BSM a répondu ${res.status}.`);
    return res.json();
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick().catch((err: unknown) => this.app.log.error(err)), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Vérifie la liaison envoyée par l'orga : équipes de cette partie, deux mortiers pas sur la même équipe n'est pas interdit. */
  async checkLink(gameId: string, link: MortarLink): Promise<MortarLink> {
    const ids = [link.teams.blue, link.teams.red].filter((x): x is string => Boolean(x));
    if (ids.length) {
      const found = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.gameId, gameId), inArray(teams.id, ids)));
      if (found.length !== new Set(ids).size) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    }
    if (link.enabled && !link.session) throw new HttpError(400, 'VALIDATION', 'Indiquez le code de session BravoSierraMortar.');
    return link;
  }

  /** Liaison modifiée : lecture immédiate, erreur oubliée. */
  linkChanged(gameId: string): void {
    this.lastPoll.delete(gameId);
    this.sync.delete(gameId);
  }

  private async link(gameId: string): Promise<{ link: MortarLink; status: string } | null> {
    const [g] = await this.db.select({ settings: games.settings, status: games.status }).from(games).where(eq(games.id, gameId));
    if (!g) return null;
    return { link: mortarLinkOf((g.settings as { mortarLink?: unknown } | null)?.mortarLink), status: g.status };
  }

  private toShot(r: ShotRow, full: boolean): MortarShot {
    return {
      id: r.id,
      bsmTeam: r.bsmTeam as BsmTeam,
      teamId: r.teamId,
      start: full ? [r.startLon, r.startLat] : null,
      end: [r.endLon, r.endLat],
      radius: r.radius,
      firedAt: full ? r.createdAt.toISOString() : null,
      impactAt: r.impactAt.toISOString(),
      by: full ? r.by : null,
      hits: null,
    };
  }

  /** État vu par l'appelant : son mortier, ses tirs en vol, les impacts passés de tous. */
  async state(gameId: string, viewer: Viewer, now = Date.now()): Promise<MortarState> {
    const l = await this.link(gameId);
    const enabled = Boolean(l?.link.enabled && l.link.session);
    if (!l || !enabled) return { enabled: false, mortars: [], shots: [], sync: viewer.kind === 'orga' ? (this.sync.get(gameId) ?? null) : null };
    const teamOf = (t: string) => l.link.teams[t as BsmTeam] ?? null;
    const mine = (teamId: string | null) => viewer.kind === 'orga' || (teamId !== null && teamId === viewer.teamId);
    const pos = await this.db.select().from(mortarPositions).where(eq(mortarPositions.gameId, gameId));
    const rows = await this.db
      .select()
      .from(mortarShots)
      .where(and(eq(mortarShots.gameId, gameId), gt(mortarShots.impactAt, new Date(now - SHOW_MS)), sql`${mortarShots.hitCount} is not null`))
      .orderBy(desc(mortarShots.impactAt))
      .limit(50);
    return {
      enabled,
      mortars: pos
        .filter((p) => teamOf(p.bsmTeam) !== null && mine(teamOf(p.bsmTeam)))
        .map((p) => ({ bsmTeam: p.bsmTeam as BsmTeam, teamId: teamOf(p.bsmTeam), position: [p.lon, p.lat] as [number, number], updatedAt: p.updatedAt.toISOString() })),
      shots: rows
        // Un tir adverse ne se voit qu'une fois tombé (impact traité par le serveur).
        .filter((r) => mine(r.teamId) || r.resolvedAt !== null)
        .map((r) => ({ ...this.toShot(r, mine(r.teamId)), hits: viewer.kind === 'orga' && r.resolvedAt ? r.hitCount : null })),
      sync: viewer.kind === 'orga' ? (this.sync.get(gameId) ?? { at: null, error: null }) : null,
    };
  }

  /** Boucle (1 s) : lit les sessions liées, puis traite les impacts arrivés à échéance. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const linked = await this.db
        .select({ id: games.id, settings: games.settings, status: games.status })
        .from(games)
        .where(and(inArray(games.status, [...LINKED_STATUSES]), sql`(${games.settings}->'mortarLink'->>'enabled')::boolean is true`));
      for (const g of linked) {
        const link = mortarLinkOf((g.settings as { mortarLink?: unknown } | null)?.mortarLink);
        if (!link.session) continue;
        if (now - (this.lastPoll.get(g.id) ?? 0) < POLL_MS) continue;
        this.lastPoll.set(g.id, now);
        await this.poll(g.id, link, g.status, now).catch((err: unknown) => {
          this.sync.set(g.id, { at: this.sync.get(g.id)?.at ?? null, error: err instanceof Error ? err.message : String(err) });
        });
      }
      await this.resolveDue(now);
    } finally {
      this.ticking = false;
    }
  }

  /** Une lecture de la session : positions des mortiers, nouveaux tirs. */
  async poll(gameId: string, link: MortarLink, status: string, now = Date.now()): Promise<void> {
    const session = encodeURIComponent(link.session);
    const [rawPos, rawShots] = await Promise.all([
      this.fetchBsm(`${session}/positions.json`),
      this.fetchBsm(`${session}/shots.json?orderBy=${encodeURIComponent('"$key"')}&limitToLast=${SHOTS_WINDOW}`),
    ]);
    this.sync.set(gameId, { at: new Date(now).toISOString(), error: null });

    // Positions : seulement si elles bougent.
    const posMap = (rawPos && typeof rawPos === 'object' ? rawPos : {}) as Record<string, unknown>;
    const known = new Map((await this.db.select().from(mortarPositions).where(eq(mortarPositions.gameId, gameId))).map((p) => [p.bsmTeam, p]));
    for (const bsmTeam of BSM_TEAMS) {
      const p = posMap[bsmTeam] as { lat?: unknown; lng?: unknown } | undefined;
      if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number' || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) continue;
      const prev = known.get(bsmTeam);
      if (prev && prev.lon === p.lng && prev.lat === p.lat) continue;
      const at = new Date(now);
      await this.db
        .insert(mortarPositions)
        .values({ gameId, bsmTeam, lon: p.lng, lat: p.lat, updatedAt: at })
        .onConflictDoUpdate({ target: [mortarPositions.gameId, mortarPositions.bsmTeam], set: { lon: p.lng, lat: p.lat, updatedAt: at } });
      const teamId = link.teams[bsmTeam];
      if (teamId) {
        this.app.io
          ?.to([rooms.orga(gameId), rooms.team(teamId)])
          .emit('mortar:position', { gameId, bsmTeam, teamId, position: [p.lng, p.lat], updatedAt: at.toISOString() });
      }
    }

    // Tirs : chacun une fois (clé BSM). Hors partie en cours, ou déjà tombé : historique, sans alerte.
    const shotMap = (rawShots && typeof rawShots === 'object' ? rawShots : {}) as Record<string, unknown>;
    const keys = Object.keys(shotMap);
    if (!keys.length) return;
    const seen = new Set(
      (await this.db.select({ k: mortarShots.bsmKey }).from(mortarShots).where(and(eq(mortarShots.gameId, gameId), inArray(mortarShots.bsmKey, keys)))).map((r) => r.k),
    );
    for (const key of keys) {
      if (seen.has(key)) continue;
      const parsed = bsmShotSchema.safeParse(shotMap[key]);
      if (!parsed.success) continue;
      const shot = parsed.data;
      const live = status === 'running' && !isStaleShot(shot, now);
      const teamId = link.teams[shot.role] ?? null;
      const [row] = await this.db
        .insert(mortarShots)
        .values({
          gameId,
          createdAt: new Date(now),
          bsmKey: key,
          bsmTeam: shot.role,
          teamId,
          startLon: shot.start.lng,
          startLat: shot.start.lat,
          endLon: shot.end.lng,
          endLat: shot.end.lat,
          radius: impactRadius(shot.tnt),
          by: shot.by ?? null,
          impactAt: new Date(live ? impactAtMs(shot, now) : now),
          resolvedAt: live ? null : new Date(now),
          hitCount: live ? 0 : null,
        })
        .onConflictDoNothing()
        .returning();
      if (!row || !live) continue;
      // En vol : l'équipe qui tire et les orgas voient la trajectoire.
      const s = this.toShot(row, true);
      this.app.io?.to([rooms.orga(gameId), ...(teamId ? [rooms.team(teamId)] : [])]).emit('mortar:shot', { gameId, ...s });
      await logEvent(this.app, {
        gameId,
        type: 'mortar_shot',
        payload: { shotId: row.id, bsmTeam: shot.role, teamId, by: row.by, start: s.start, end: s.end, radius: row.radius, impactAt: s.impactAt },
        visibleToTeamIds: teamId ? [teamId] : [],
        occurredAt: new Date(now),
      });
    }
  }

  /** Impacts arrivés : joueurs dans la zone prévenus (et touchés si l'orga l'a choisi), impact montré à tous. */
  async resolveDue(now = Date.now()): Promise<void> {
    const due = await this.db
      .select()
      .from(mortarShots)
      .where(and(isNull(mortarShots.resolvedAt), lte(mortarShots.impactAt, new Date(now))))
      .limit(100);
    for (const shot of due) {
      const [done] = await this.db
        .update(mortarShots)
        .set({ resolvedAt: new Date(now) })
        .where(and(eq(mortarShots.id, shot.id), isNull(mortarShots.resolvedAt)))
        .returning();
      if (!done) continue;
      const l = await this.link(shot.gameId);
      const center = sql`ST_SetSRID(ST_MakePoint(${shot.endLon}, ${shot.endLat}), 4326)::geography`;
      const hit = await this.db
        .select({ id: memberships.id, teamId: memberships.teamId, status: memberships.status, name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
        .from(positions)
        .innerJoin(memberships, eq(memberships.id, positions.membershipId))
        .innerJoin(players, eq(players.id, memberships.playerId))
        .where(
          and(
            eq(positions.gameId, shot.gameId),
            isNull(memberships.removedAt),
            ne(memberships.status, 'out'),
            gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
            sql`ST_DWithin(${positions.point}::geography, ${center}, ${shot.radius})`,
          ),
        );
      await this.db.update(mortarShots).set({ hitCount: hit.length }).where(eq(mortarShots.id, shot.id));
      const at = new Date(now).toISOString();
      for (const m of hit) {
        this.app.io?.to(rooms.player(m.id)).emit('zone:alert', { zoneId: `mortar-${shot.id}`, zoneName: 'Mortier', event: 'enter', message: 'Touché par un tir de mortier !', at });
        if (l?.link.hitSetsStatus && m.status !== 'hit') await this.app.live.setStatus({ membershipId: m.id, gameId: shot.gameId, teamId: m.teamId }, 'hit', now);
      }
      // L'impact se voit de tous (sans le départ ni le tireur pour les adversaires).
      const full = this.toShot(done, true);
      const blind = this.toShot(done, false);
      const teamIds = (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, shot.gameId))).map((t) => t.id);
      this.app.io?.to(rooms.orga(shot.gameId)).emit('mortar:impact', { gameId: shot.gameId, ...full, hits: hit.length });
      for (const teamId of teamIds) {
        this.app.io
          ?.to(rooms.team(teamId))
          .except(rooms.orga(shot.gameId))
          .emit('mortar:impact', { gameId: shot.gameId, ...(teamId === shot.teamId ? full : blind) });
      }
      await logEvent(this.app, {
        gameId: shot.gameId,
        type: 'mortar_impact',
        payload: { shotId: shot.id, bsmTeam: shot.bsmTeam, teamId: shot.teamId, end: full.end, radius: shot.radius, hits: hit.map((m) => ({ membershipId: m.id, name: m.name, teamId: m.teamId })) },
        visibleToTeamIds: [],
        isKeyEvent: true,
        occurredAt: new Date(now),
      });
    }
  }
}
