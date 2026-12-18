import type { FastifyInstance } from 'fastify';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { MEDIC_TREATING_MAX_MS, medicLinkOf, type MedicAccess, type MedicDraw, type MedicDrawEvent, type MedicGame, type MedicLink } from '@bse/shared';
import { eventLog, games, memberships, players, positions, teams } from '../db/schema.js';
import { HttpError } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { memberAudience, soloGames } from '../live/rooms.js';

const FETCH_TIMEOUT_MS = 5_000;

/** Lecture REST de la base de BSE Médical (remplaçable en test). */
export type MedicFetch = (path: string) => Promise<unknown>;

type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };

/**
 * Connecteur BSE Médical (D103). Le serveur ne lit la base de BSE Médical que pour
 * montrer à l'orga la partie et ses équipes (rattachement) ; le tirage lui-même
 * est rapporté par le téléphone au retour de BSE Médical, et le serveur y ajoute
 * l'heure et la dernière position connue du joueur avant de le journaliser.
 */
export class MedicService {
  fetchMedic: MedicFetch;
  private token: { value: string; until: number } | null = null;
  private refresh: string | null = null;
  /** Tirages en cours d'écriture : deux envois simultanés du même tirage n'en notent qu'un. */
  private inflight = new Set<string>();
  /** Soins en cours, en mémoire : partie → joueur → équipe et minuterie d'effacement. */
  private treating = new Map<string, Map<string, { teamId: string | null; timer: NodeJS.Timeout }>>();

  constructor(private readonly app: FastifyInstance) {
    this.fetchMedic = (path) => this.defaultFetch(path);
  }

  private get db() {
    return this.app.db;
  }

  /**
   * Les parties de BSE Médical ne se lisent qu'authentifié (règles de sa base) : le
   * serveur prend une identité anonyme Firebase, comme un joueur, une seule fois, puis
   * en renouvelle le jeton (une heure) sans recréer de compte.
   */
  private async idToken(): Promise<string> {
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const key = encodeURIComponent(this.app.config.MEDIC_API_KEY);
    const post = (url: string, body: string, type: string) =>
      fetch(url, { method: 'POST', headers: { 'content-type': type }, body, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (this.refresh) {
      const res = await post(`https://securetoken.googleapis.com/v1/token?key=${key}`, `grant_type=refresh_token&refresh_token=${encodeURIComponent(this.refresh)}`, 'application/x-www-form-urlencoded');
      if (res.ok) {
        const b = (await res.json()) as { id_token: string; refresh_token: string; expires_in: string };
        this.refresh = b.refresh_token;
        this.token = { value: b.id_token, until: Date.now() + (Number(b.expires_in) - 300) * 1000 };
        return b.id_token;
      }
      this.refresh = null;
    }
    const res = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`, JSON.stringify({ returnSecureToken: true }), 'application/json');
    if (!res.ok) throw new Error(`Authentification BSE Médical refusée (${res.status}).`);
    const b = (await res.json()) as { idToken: string; refreshToken: string; expiresIn: string };
    this.refresh = b.refreshToken;
    this.token = { value: b.idToken, until: Date.now() + (Number(b.expiresIn) - 300) * 1000 };
    return b.idToken;
  }

  private async defaultFetch(path: string): Promise<unknown> {
    const base = this.app.config.MEDIC_DB_URL.replace(/\/$/, '');
    if (!base) throw new Error('Connecteur BSE Médical coupé (MEDIC_DB_URL vide).');
    const res = await fetch(`${base}/${path}?auth=${encodeURIComponent(await this.idToken())}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (res.status === 401) this.token = null;
    if (!res.ok) throw new Error(`BSE Médical a répondu ${res.status}.`);
    return res.json();
  }

  /** La partie BSE Médical et ses équipes (sans l'équipe « orga » de BSE Médical). */
  async readGame(code: string): Promise<MedicGame> {
    let raw: unknown;
    try {
      const [meta, cfgTeams] = await Promise.all([this.fetchMedic(`parties/${code}/meta.json`), this.fetchMedic(`parties/${code}/config/teams.json`)]);
      raw = { meta, teams: cfgTeams };
    } catch (e) {
      throw new HttpError(502, 'UPSTREAM', `BSE Médical injoignable : ${(e as Error).message}`);
    }
    const { meta, teams: list } = raw as { meta: { nom?: unknown; close?: unknown } | null; teams: unknown };
    if (!meta) throw new HttpError(404, 'NOT_FOUND', `Aucune partie BSE Médical « ${code} ». Vérifiez le code (Multijoueur → liaison en ligne).`);
    const arr = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : [];
    const str = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : '');
    return {
      code,
      name: str(meta.nom, 60) || code,
      closed: meta.close === true,
      teams: arr
        .map((t) => t as { id?: unknown; name?: unknown; color?: unknown })
        .filter((t) => typeof t.id === 'string' && t.id && t.id !== 'orga')
        .map((t) => ({ id: str(t.id, 40), name: str(t.name, 40) || str(t.id, 40), color: str(t.color, 24) || '#888888' })),
    };
  }

  /** Vérifie la liaison envoyée par l'orga : équipes de cette partie, code présent si activée. */
  async checkLink(gameId: string, link: MedicLink): Promise<MedicLink> {
    const ids = Object.keys(link.teams);
    if (ids.length) {
      const found = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.gameId, gameId), inArray(teams.id, ids)));
      if (found.length !== ids.length) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    }
    if (link.enabled && !link.code) throw new HttpError(400, 'VALIDATION', 'Indiquez le code de la partie BSE Médical.');
    return link;
  }

  async link(gameId: string): Promise<MedicLink> {
    const [g] = await this.db.select({ settings: games.settings }).from(games).where(eq(games.id, gameId));
    if (!g) throw new HttpError(404, 'NOT_FOUND', 'Partie introuvable.');
    return medicLinkOf((g.settings as { medicLink?: unknown } | null)?.medicLink);
  }

  /** Bouton médical : seulement pour un joueur dont l'équipe est rattachée. Soins en cours : ceux que l'appelant voit. */
  async access(gameId: string, viewer: Viewer & { membershipId?: string }): Promise<MedicAccess> {
    const l = await this.link(gameId);
    const on = l.enabled && !!l.code;
    const medicTeamId = on && viewer.kind === 'member' && viewer.teamId ? (l.teams[viewer.teamId] ?? null) : null;
    const treating = on && l.showWhileTreating ? [...(this.treating.get(gameId) ?? new Map()).entries()] : [];
    // Mêmes règles que les positions : l'orga voit tout, un joueur son équipe (lui seul en Battle Royale solo).
    const visible = treating.filter(([id, t]) =>
      viewer.kind === 'orga' ? true : id === viewer.membershipId || (!soloGames.has(gameId) && t.teamId !== null && t.teamId === viewer.teamId),
    );
    return {
      enabled: on && (viewer.kind === 'orga' || medicTeamId !== null),
      appUrl: this.app.config.MEDIC_APP_URL,
      code: on ? l.code : '',
      medicTeamId,
      showWhileTreating: on && l.showWhileTreating,
      treating: visible.map(([id]) => id),
    };
  }

  /**
   * Le joueur part soigner dans BSE Médical (active) ou en revient. Seulement si l'orga a
   * choisi de le montrer ; diffusé à ceux qui voient sa position ; effacé seul au bout de
   * dix minutes si le joueur ne revient pas.
   */
  async setTreating(gameId: string, membershipId: string, teamId: string | null, active: boolean): Promise<void> {
    const l = await this.link(gameId);
    const map = this.treating.get(gameId) ?? new Map();
    const had = map.get(membershipId);
    if (had) clearTimeout(had.timer);
    if (active && l.enabled && l.showWhileTreating && teamId && l.teams[teamId]) {
      const timer = setTimeout(() => void this.setTreating(gameId, membershipId, teamId, false), MEDIC_TREATING_MAX_MS);
      timer.unref();
      map.set(membershipId, { teamId, timer });
      this.treating.set(gameId, map);
      this.app.io?.to(memberAudience(gameId, teamId, membershipId)).emit('medic:treating', { membershipId, active: true });
      return;
    }
    if (!had) return;
    map.delete(membershipId);
    this.app.io?.to(memberAudience(gameId, teamId, membershipId)).emit('medic:treating', { membershipId, active: false });
  }

  /** Liaison changée : soins en cours oubliés (les téléphones relisent l'accès). */
  linkChanged(gameId: string): void {
    for (const t of this.treating.get(gameId)?.values() ?? []) clearTimeout(t.timer);
    this.treating.delete(gameId);
  }

  /**
   * Tirage rapporté au retour de BSE Médical : heure du serveur, dernière position
   * connue du joueur, nom et équipe. Un même identifiant n'est journalisé qu'une fois.
   */
  async recordDraw(gameId: string, membershipId: string, draw: MedicDraw): Promise<{ recorded: boolean }> {
    if (this.inflight.has(draw.id)) return { recorded: false };
    this.inflight.add(draw.id);
    try {
      return await this.writeDraw(gameId, membershipId, draw);
    } finally {
      this.inflight.delete(draw.id);
    }
  }

  private async writeDraw(gameId: string, membershipId: string, draw: MedicDraw): Promise<{ recorded: boolean }> {
    const access = await this.link(gameId);
    const [m] = await this.db
      .select({ teamId: memberships.teamId, name: sql<string>`coalesce(${players.callsign}, ${players.nickname})` })
      .from(memberships)
      .innerJoin(players, eq(players.id, memberships.playerId))
      .where(and(eq(memberships.id, membershipId), eq(memberships.gameId, gameId)));
    if (!m) throw new HttpError(404, 'NOT_FOUND', 'Joueur introuvable.');
    if (!access.enabled || !m.teamId || !access.teams[m.teamId]) throw new HttpError(403, 'FORBIDDEN', "BSE Médical n'est pas relié à votre équipe.");
    const [dup] = await this.db
      .select({ id: eventLog.id })
      .from(eventLog)
      .where(and(eq(eventLog.gameId, gameId), eq(eventLog.type, 'medic_draw'), sql`${eventLog.payload}->>'drawId' = ${draw.id}`));
    if (dup) return { recorded: false };
    const [p] = await this.db
      .select({ lon: sql<number>`ST_X(${positions.point})`, lat: sql<number>`ST_Y(${positions.point})`, at: positions.recordedAt })
      .from(positions)
      .where(eq(positions.membershipId, membershipId));
    const payload: MedicDrawEvent = {
      drawId: draw.id,
      membershipId,
      name: m.name,
      teamId: m.teamId,
      card: draw.card,
      severity: draw.severity,
      source: draw.source,
      position: p ? [p.lon, p.lat] : null,
      positionAt: p ? p.at.toISOString() : null,
    };
    await logEvent(this.app, { gameId, type: 'medic_draw', payload, visibleToTeamIds: [m.teamId], isKeyEvent: false });
    // Soin terminé : la croix sur le joueur s'en va.
    await this.setTreating(gameId, membershipId, m.teamId, false);
    return { recorded: true };
  }
}
