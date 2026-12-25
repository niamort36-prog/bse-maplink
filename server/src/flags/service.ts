import { randomInt } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  captureProgressAt,
  captureRefusal,
  captureStep,
  flagRulesOf,
  STALE_AFTER_MS,
  type CaptureCancel,
  type CaptureResult,
  type FlagCapture,
  FLAG_CODE_ALPHABET,
  FLAG_CODE_LENGTH,
  flagCodeFromText,
  allConditionFlagIds,
  prerequisitesLoop,
  type FlagCondition,
  type FlagPrerequisites,
  type FlagPrerequisitesInput,
  type CaptureRefusal,
  type ErrorCode,
  type Flag,
  type FlagInput,
  type FlagPatch,
  type FlagTag,
} from '@bse/shared';
import { flags, flagTags, gameOrgas, games, memberships, perkActivations, players, positions, teams } from '../db/schema.js';
import { modesOf } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

type FlagRow = typeof flags.$inferSelect;
type CaptureState = FlagCapture & { fromTeamId: string | null; radius: number; signalSince: number | null };

const TICK_MS = 1_000;
/** Sans position fraîche du joueur pendant ce temps, la capture s'annule. */
const SIGNAL_GRACE_MS = 60_000;

function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };

const REFUSALS: Record<CaptureRefusal, [number, ErrorCode, string]> = {
  FLAG_OWN: [409, 'FLAG_OWN', 'Ce drapeau est déjà à votre équipe.'],
  FLAG_LOCKED: [409, 'FLAG_LOCKED', 'Ce drapeau est verrouillé : impossible de le prendre pour l\'instant.'],
  FLAG_PREREQUISITES: [409, 'FLAG_PREREQUISITES', 'Votre équipe doit d\'abord tenir les drapeaux qui y mènent.'],
};

const condition = (c: Partial<FlagCondition> | undefined): FlagCondition => ({ flagIds: c?.flagIds ?? [], mode: c?.mode === 'any' ? 'any' : 'all' });

/** Conditions lues en base ou reçues (les anciennes lignes n'ont pas `byTeam`, D75). */
export function normalizePrerequisites(p: FlagPrerequisitesInput | null | undefined): FlagPrerequisites {
  const byTeam: Record<string, FlagCondition> = {};
  for (const [teamId, c] of Object.entries(p?.byTeam ?? {})) byTeam[teamId] = condition(c);
  return { ...condition(p ?? undefined), byTeam };
}

/** Vue d'un drapeau ; le QR (tagId) n'est montré qu'aux orgas. */
export function toFlag(r: FlagRow, orga: boolean): Flag {
  return {
    id: r.id,
    gameId: r.gameId,
    name: r.name,
    position: [r.lon, r.lat],
    ownerTeamId: r.ownerTeamId,
    orgaLocked: r.orgaLocked,
    prerequisites: normalizePrerequisites(r.prerequisites),
    tagId: orga ? r.tagId : null,
    hasQr: r.tagId !== null,
    value: r.value ?? 1,
    capturedAt: r.capturedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
  };
}

function newCode(): string {
  let s = '';
  for (let i = 0; i < FLAG_CODE_LENGTH; i++) s += FLAG_CODE_ALPHABET[randomInt(FLAG_CODE_ALPHABET.length)];
  return s;
}

/**
 * Mode « capture de drapeaux » (D71). Le serveur arbitre : QR, verrous,
 * conditions. Chaque version d'un drapeau est notée au journal pour le replay.
 */
export class FlagService {
  /** Une capture à la fois par drapeau : deux scans simultanés ne passent pas tous les deux. */
  private locks = new Set<string>();
  /** Captures en cours (délai activé, D72), par drapeau. En mémoire : un redémarrage les annule. */
  private captures = new Map<string, CaptureState>();
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  private async modeOn(gameId: string): Promise<boolean> {
    const [g] = await this.db.select({ settings: games.settings }).from(games).where(eq(games.id, gameId));
    return modesOf(g?.settings).includes('flags');
  }

  private async rows(gameId: string): Promise<FlagRow[]> {
    return this.db.select().from(flags).where(eq(flags.gameId, gameId)).orderBy(asc(flags.createdAt));
  }

  /** Drapeaux de la partie : tout le monde les voit (objectifs communs), pourvu que le mode soit actif. */
  async list(gameId: string, viewer: Viewer): Promise<Flag[]> {
    if (viewer.kind === 'member' && !(await this.modeOn(gameId))) return [];
    return (await this.rows(gameId)).map((r) => toFlag(r, viewer.kind === 'orga'));
  }

  private async broadcast(r: FlagRow) {
    this.app.io.to(rooms.orga(r.gameId)).emit('flag:upserted', toFlag(r, true));
    if (await this.modeOn(r.gameId)) this.app.io.to(rooms.game(r.gameId)).except(rooms.orga(r.gameId)).emit('flag:upserted', toFlag(r, false));
  }

  private async teamIds(gameId: string): Promise<string[]> {
    return (await this.db.select({ id: teams.id }).from(teams).where(eq(teams.gameId, gameId))).map((t) => t.id);
  }

  private async journal(r: FlagRow, type: 'flag_created' | 'flag_updated') {
    await logEvent(this.app, { gameId: r.gameId, type, payload: { flagId: r.id, name: r.name, flag: toFlag(r, false) }, visibleToTeamIds: await this.teamIds(r.gameId) });
  }

  /** Vérifie équipe, conditions (pas de boucle) et QR d'un drapeau de cette partie ; renvoie les conditions à écrire. */
  private async validate(gameId: string, flagId: string | null, v: { ownerTeamId?: string | null; prerequisites?: FlagPrerequisitesInput; tagId?: string | null }) {
    if (v.ownerTeamId) {
      const [t] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, v.ownerTeamId), eq(teams.gameId, gameId)));
      if (!t) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    }
    let checked: FlagPrerequisites | undefined;
    if (v.prerequisites) {
      const p = normalizePrerequisites(v.prerequisites);
      const all = await this.rows(gameId);
      const known = new Set(all.map((r) => r.id));
      if (allConditionFlagIds(p).some((id) => !known.has(id) || id === flagId)) throw new HttpError(400, 'VALIDATION', 'Condition sur un drapeau inconnu.');
      // Une équipe supprimée depuis perd simplement ses conditions propres.
      const teamIds = new Set(await this.teamIds(gameId));
      for (const id of Object.keys(p.byTeam)) if (!teamIds.has(id)) delete p.byTeam[id];
      // Une boucle se cherche équipe par équipe : chacune a son propre chemin (D75).
      const graph = all.map((r) => ({ id: r.id, prerequisites: r.id === flagId ? p : normalizePrerequisites(r.prerequisites) }));
      if (flagId && prerequisitesLoop(graph)) {
        throw new HttpError(400, 'VALIDATION', 'Ces conditions tournent en rond : un drapeau dépendrait de lui-même.');
      }
      checked = p;
    }
    if (v.tagId) {
      const tags = await this.tags(gameId);
      if (!tags.some((t) => t.id === v.tagId)) throw new HttpError(400, 'VALIDATION', 'QR inconnu.');
      const [used] = await this.db.select({ id: flags.id }).from(flags).where(and(eq(flags.gameId, gameId), eq(flags.tagId, v.tagId), flagId ? ne(flags.id, flagId) : undefined));
      if (used) throw new HttpError(409, 'CONFLICT', 'Ce QR sert déjà à un autre drapeau de la partie.');
    }
    return checked;
  }

  async create(gameId: string, input: Required<FlagInput>): Promise<Flag> {
    const prerequisites = await this.validate(gameId, null, input);
    const [row] = await this.db
      .insert(flags)
      .values({
        gameId,
        name: input.name,
        lon: input.position[0],
        lat: input.position[1],
        ownerTeamId: input.ownerTeamId,
        orgaLocked: input.orgaLocked,
        prerequisites: prerequisites ?? normalizePrerequisites(undefined),
        tagId: input.tagId,
        value: input.value ?? 1,
      })
      .returning();
    await this.journal(row!, 'flag_created');
    await this.broadcast(row!);
    return toFlag(row!, true);
  }

  /** Modification par l'orga, à tout moment de la partie : propriétaire, verrou, conditions, QR, position. */
  async update(gameId: string, flagId: string, patch: FlagPatch): Promise<Flag> {
    const [cur] = await this.db.select().from(flags).where(and(eq(flags.id, flagId), eq(flags.gameId, gameId)));
    if (!cur) throw notFound('Drapeau introuvable.');
    const prerequisites = await this.validate(gameId, flagId, patch);
    const ownerChanged = patch.ownerTeamId !== undefined && patch.ownerTeamId !== cur.ownerTeamId;
    const [row] = await this.db
      .update(flags)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.position ? { lon: patch.position[0], lat: patch.position[1] } : {}),
        ...(patch.ownerTeamId !== undefined ? { ownerTeamId: patch.ownerTeamId } : {}),
        ...(patch.orgaLocked !== undefined ? { orgaLocked: patch.orgaLocked } : {}),
        ...(prerequisites ? { prerequisites } : {}),
        ...(patch.tagId !== undefined ? { tagId: patch.tagId } : {}),
        ...(patch.value !== undefined ? { value: patch.value } : {}),
        updatedAt: new Date(),
      })
      .where(eq(flags.id, flagId))
      .returning();
    if (ownerChanged) {
      await this.endPerksOfOthers(row!);
      await this.endCapture(flagId, 'cancelled', 'orga');
    }
    await this.journal(row!, 'flag_updated');
    await this.broadcast(row!);
    return toFlag(row!, true);
  }

  async remove(gameId: string, flagId: string): Promise<void> {
    const [row] = await this.db.delete(flags).where(and(eq(flags.id, flagId), eq(flags.gameId, gameId))).returning();
    if (!row) throw notFound('Drapeau introuvable.');
    await this.endCapture(flagId, 'cancelled', 'flag');
    // Les autres drapeaux ne dépendent plus de lui.
    for (const r of await this.rows(gameId)) {
      const p = normalizePrerequisites(r.prerequisites);
      if (!allConditionFlagIds(p).includes(flagId)) continue;
      const strip = (c: FlagCondition): FlagCondition => ({ mode: c.mode, flagIds: c.flagIds.filter((x) => x !== flagId) });
      const byTeam = Object.fromEntries(Object.entries(p.byTeam).map(([team, c]) => [team, strip(c)]));
      await this.update(gameId, r.id, { prerequisites: { ...strip(p), byTeam } });
    }
    await logEvent(this.app, { gameId, type: 'flag_deleted', payload: { flagId, name: row.name }, visibleToTeamIds: await this.teamIds(gameId) });
    this.app.io.to(rooms.game(gameId)).emit('flag:removed', { id: flagId });
  }

  /** Fin du verrou (perk) actif sur ce drapeau, ou null. Un verrou brouillé ne protège plus. */
  async perkLockEnd(flagId: string, now = Date.now()): Promise<number | null> {
    const at = new Date(now);
    const [lock] = await this.db
      .select({ endsAt: perkActivations.endsAt })
      .from(perkActivations)
      .where(
        and(
          eq(perkActivations.flagId, flagId),
          eq(perkActivations.perkId, 'flagLock'),
          lte(perkActivations.startsAt, at),
          gt(perkActivations.endsAt, at),
          isNull(perkActivations.cancelledAt),
          isNull(perkActivations.neutralizedAt),
        ),
      )
      .orderBy(desc(perkActivations.endsAt))
      .limit(1);
    return lock ? lock.endsAt.getTime() : null;
  }

  /** Le drapeau change de camp : verrous et alarmes de l'ancien propriétaire s'arrêtent (la boucle des perks l'annonce). */
  private async endPerksOfOthers(r: FlagRow) {
    await this.db
      .update(perkActivations)
      .set({ cancelledAt: new Date() })
      .where(
        and(
          eq(perkActivations.flagId, r.id),
          isNull(perkActivations.cancelledAt),
          gt(perkActivations.endsAt, new Date()),
          r.ownerTeamId ? ne(perkActivations.teamId, r.ownerTeamId) : undefined,
        ),
      );
  }

  /**
   * Scan d'un joueur sur le terrain : le QR prouve qu'il est au drapeau. Sans
   * délai, le drapeau change de camp aussitôt ; avec délai (D72), la capture
   * démarre et la boucle la suit (rester dans la zone, pauses).
   */
  async capture(
    gameId: string,
    actor: { membershipId: string; teamId: string | null; level: number },
    flagId: string,
    text: string,
    now = Date.now(),
  ): Promise<CaptureResult> {
    const [game] = await this.db.select({ status: games.status, settings: games.settings }).from(games).where(eq(games.id, gameId));
    if (!modesOf(game?.settings).includes('flags')) throw new HttpError(409, 'MODE_DISABLED', 'La capture de drapeaux n\'est pas activée dans cette partie.');
    if (game?.status !== 'running') throw new HttpError(409, 'GAME_NOT_RUNNING', 'La partie n\'est pas en cours.');
    if (!actor.teamId) throw new HttpError(403, 'FORBIDDEN', 'Vous n\'êtes dans aucune équipe.');
    const rules = flagRulesOf((game.settings as { flagRules?: unknown } | null)?.flagRules);
    if (!rules.captureLevels.includes(actor.level)) throw new HttpError(403, 'FLAG_LEVEL', 'Votre grade ne permet pas de capturer les drapeaux.');
    if (this.locks.has(flagId)) throw new HttpError(409, 'FLAG_BUSY', 'Capture déjà en cours sur ce drapeau.');
    this.locks.add(flagId);
    try {
      const all = await this.rows(gameId);
      const flag = all.find((r) => r.id === flagId);
      if (!flag) throw notFound('Drapeau introuvable.');
      const code = flagCodeFromText(text);
      const [tag] = code && flag.tagId ? await this.db.select({ code: flagTags.code }).from(flagTags).where(eq(flagTags.id, flag.tagId)) : [];
      if (!tag || tag.code !== code) throw new HttpError(400, 'FLAG_CODE', 'Ce QR n\'est pas celui de ce drapeau.');
      const running = this.captures.get(flagId);
      if (running) {
        if (running.membershipId === actor.membershipId) return { flag: toFlag(flag, false), capture: this.publicCapture(running, true) };
        if (flag.ownerTeamId === actor.teamId) throw new HttpError(...REFUSALS.FLAG_OWN);
        throw new HttpError(409, 'FLAG_BUSY', running.teamId === actor.teamId ? 'Un équipier capture déjà ce drapeau.' : 'Une capture adverse est déjà en cours sur ce drapeau.');
      }
      const owners = new Map(all.map((r) => [r.id, r.ownerTeamId]));
      const lockEnd = await this.perkLockEnd(flagId, now);
      const refusal = captureRefusal(toFlag(flag, false), actor.teamId, (id) => owners.get(id), lockEnd !== null);
      if (refusal === 'FLAG_LOCKED') {
        throw new HttpError(
          409,
          'FLAG_LOCKED',
          flag.orgaLocked ? 'L\'orga a bloqué la capture de ce drapeau.' : `Drapeau verrouillé : impossible de le capturer avant ${mmss(lockEnd! - now)}.`,
        );
      }
      if (refusal) throw new HttpError(...REFUSALS[refusal]);
      if (!rules.captureDelay.enabled) return { flag: await this.take(flag, actor.teamId, actor.membershipId, now), capture: null };

      // Délai : le joueur doit être dans la zone au moment du scan (si sa position est connue).
      const radius = rules.captureDelay.diameter / 2;
      const where = await this.distanceOf(actor.membershipId, flag, now);
      if (where !== null && where > radius) {
        throw new HttpError(409, 'FLAG_TOO_FAR', `Vous êtes à ${Math.round(where)} m du drapeau : la zone de capture fait ${rules.captureDelay.diameter} m de diamètre.`);
      }
      const [me] = await this.db.select({ nickname: players.nickname }).from(memberships).innerJoin(players, eq(players.id, memberships.playerId)).where(eq(memberships.id, actor.membershipId));
      const iso = new Date(now).toISOString();
      const state: CaptureState = {
        flagId,
        gameId,
        teamId: actor.teamId,
        membershipId: actor.membershipId,
        by: me?.nickname ?? null,
        durationMs: rules.captureDelay.durationSec * 1000,
        progressMs: 0,
        paused: where === null ? 'signal' : null,
        startedAt: iso,
        at: iso,
        fromTeamId: flag.ownerTeamId,
        radius,
        signalSince: where === null ? now : null,
      };
      this.captures.set(flagId, state);
      await logEvent(this.app, {
        gameId,
        type: 'flag_capture_started',
        payload: { flagId, name: flag.name, teamId: actor.teamId, fromTeamId: flag.ownerTeamId, membershipId: actor.membershipId, durationSec: rules.captureDelay.durationSec },
        visibleToTeamIds: await this.teamIds(gameId),
      });
      this.emitCapture(state);
      return { flag: toFlag(flag, false), capture: this.publicCapture(state, true) };
    } finally {
      this.locks.delete(flagId);
    }
  }

  /** Le drapeau passe à l'équipe : verrous et alarmes adverses s'arrêtent, journal, diffusion. */
  private async take(flag: FlagRow, teamId: string, membershipId: string | null, now: number): Promise<Flag> {
    const [row] = await this.db.update(flags).set({ ownerTeamId: teamId, capturedAt: new Date(now), updatedAt: new Date(now) }).where(eq(flags.id, flag.id)).returning();
    await this.endPerksOfOthers(row!);
    await logEvent(this.app, {
      gameId: flag.gameId,
      type: 'flag_captured',
      payload: { flagId: flag.id, name: row!.name, teamId, fromTeamId: flag.ownerTeamId, membershipId, flag: toFlag(row!, false) },
      visibleToTeamIds: await this.teamIds(flag.gameId),
      isKeyEvent: true,
    });
    await this.broadcast(row!);
    // Score (D76) : bonus de prise, et peut-être la victoire (tous les drapeaux).
    await this.app.scores?.onCaptured(row!, now);
    // Économie de perks (D88) : la prise rapporte des points de commandement.
    await this.app.command?.award(flag.gameId, teamId, 'flagCapture', now, row!.name);
    return toFlag(row!, false);
  }

  /** Distance (m) entre la dernière position fraîche du joueur et le drapeau, ou null si inconnue. */
  private async distanceOf(membershipId: string, flag: Pick<FlagRow, 'lon' | 'lat'>, now: number): Promise<number | null> {
    const center = sql`ST_SetSRID(ST_MakePoint(${flag.lon}, ${flag.lat}), 4326)::geography`;
    const [p] = await this.db
      .select({ d: sql<number>`ST_Distance(${positions.point}::geography, ${center})` })
      .from(positions)
      .where(and(eq(positions.membershipId, membershipId), gt(positions.recordedAt, new Date(now - STALE_AFTER_MS))));
    return p ? Number(p.d) : null;
  }

  /** Ennemis (autres équipes, en vie, d'un grade qui bloque) à position fraîche dans la zone. */
  private async enemiesInside(c: CaptureState, flag: Pick<FlagRow, 'lon' | 'lat'>, levels: number[], now: number): Promise<number> {
    const center = sql`ST_SetSRID(ST_MakePoint(${flag.lon}, ${flag.lat}), 4326)::geography`;
    const rows = await this.db
      .select({ id: memberships.id })
      .from(positions)
      .innerJoin(memberships, eq(memberships.id, positions.membershipId))
      .where(
        and(
          eq(positions.gameId, c.gameId),
          isNull(memberships.removedAt),
          sql`${memberships.teamId} is not null and ${memberships.teamId} <> ${c.teamId}`,
          eq(memberships.status, 'alive'),
          inArray(memberships.level, levels),
          gt(positions.recordedAt, new Date(now - STALE_AFTER_MS)),
          sql`ST_DWithin(${positions.point}::geography, ${center}, ${c.radius})`,
        ),
      );
    return rows.length;
  }

  /** Vue d'une capture : le nom du joueur n'est donné qu'à son équipe et aux orgas. */
  private publicCapture(c: CaptureState, withName: boolean): FlagCapture {
    return {
      flagId: c.flagId,
      gameId: c.gameId,
      teamId: c.teamId,
      membershipId: withName ? c.membershipId : null,
      by: withName ? c.by : null,
      durationMs: c.durationMs,
      progressMs: c.progressMs,
      paused: c.paused,
      startedAt: c.startedAt,
      at: c.at,
    };
  }

  /** Tout le monde voit la capture (le drapeau « charge » sur la carte) ; seuls l'équipe et les orgas savent qui. */
  private emitCapture(c: CaptureState) {
    this.app.io.to([rooms.orga(c.gameId), rooms.team(c.teamId)]).emit('flag:capture', this.publicCapture(c, true));
    this.app.io.to(rooms.game(c.gameId)).except([rooms.orga(c.gameId), rooms.team(c.teamId)]).emit('flag:capture', this.publicCapture(c, false));
  }

  async rules(gameId: string) {
    const [g] = await this.db.select({ settings: games.settings }).from(games).where(eq(games.id, gameId));
    const settings = (g?.settings ?? {}) as { flagRules?: unknown; modes?: string[] };
    const rules = flagRulesOf(settings.flagRules);
    // Mode coupé : ni ligne de front ni terrain rempli par-dessus un autre mode.
    return { ...rules, frontLine: rules.frontLine && !!settings.modes?.includes('flags') };
  }

  /** Captures en cours de la partie, vues par cet appelant (reprise après reconnexion). */
  currentCaptures(gameId: string, viewer: Viewer): FlagCapture[] {
    return [...this.captures.values()]
      .filter((c) => c.gameId === gameId)
      .map((c) => this.publicCapture(c, viewer.kind === 'orga' || viewer.teamId === c.teamId));
  }

  /** Fin d'une capture en cours : prise du drapeau ou annulation (et pourquoi). */
  private async endCapture(flagId: string, result: 'captured' | 'cancelled', reason: CaptureCancel | null) {
    const c = this.captures.get(flagId);
    if (!c) return;
    this.captures.delete(flagId);
    const ended = { flagId, teamId: c.teamId, membershipId: c.membershipId, result, reason };
    this.app.io.to([rooms.orga(c.gameId), rooms.team(c.teamId)]).emit('flag:captureEnded', ended);
    this.app.io.to(rooms.game(c.gameId)).except([rooms.orga(c.gameId), rooms.team(c.teamId)]).emit('flag:captureEnded', { ...ended, membershipId: null });
    if (result === 'cancelled') {
      const [f] = await this.db.select({ name: flags.name }).from(flags).where(eq(flags.id, flagId));
      await logEvent(this.app, {
        gameId: c.gameId,
        type: 'flag_capture_cancelled',
        payload: { flagId, name: f?.name ?? '', teamId: c.teamId, membershipId: c.membershipId, reason },
        visibleToTeamIds: await this.teamIds(c.gameId),
      });
    }
  }

  start(): void {
    this.timer ??= setInterval(() => void this.tick().catch((err: unknown) => this.app.log.error(err)), TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Boucle des captures (1 s) : zone, verrous, ennemis, fin de partie, puis prise du drapeau. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking || this.captures.size === 0) return;
    this.ticking = true;
    try {
      for (const c of [...this.captures.values()]) {
        const [game] = await this.db.select({ status: games.status, settings: games.settings }).from(games).where(eq(games.id, c.gameId));
        const [flag] = await this.db.select().from(flags).where(eq(flags.id, c.flagId));
        if (!game || !flag) {
          await this.endCapture(c.flagId, 'cancelled', 'flag');
          continue;
        }
        const rules = flagRulesOf((game.settings as { flagRules?: unknown } | null)?.flagRules);
        const [member] = await this.db.select({ removedAt: memberships.removedAt, teamId: memberships.teamId }).from(memberships).where(eq(memberships.id, c.membershipId!));
        if (!member || member.removedAt || member.teamId !== c.teamId) {
          await this.endCapture(c.flagId, 'cancelled', 'left');
          continue;
        }
        const d = await this.distanceOf(c.membershipId!, flag, now);
        const locked = flag.orgaLocked || (await this.perkLockEnd(flag.id, now)) !== null;
        const step = captureStep({
          gameStatus: game.status,
          locked,
          capturerInside: d === null ? null : d <= c.radius,
          enemiesInside: d !== null && d <= c.radius ? await this.enemiesInside(c, flag, rules.contestLevels, now) : 0,
        });
        if ('cancel' in step) {
          await this.endCapture(c.flagId, 'cancelled', step.cancel);
          continue;
        }
        c.signalSince = step.paused === 'signal' ? (c.signalSince ?? now) : null;
        if (c.signalSince !== null && now - c.signalSince >= SIGNAL_GRACE_MS) {
          await this.endCapture(c.flagId, 'cancelled', 'signal');
          continue;
        }
        const progress = captureProgressAt(c, now);
        const changed = step.paused !== c.paused;
        c.progressMs = progress;
        c.at = new Date(now).toISOString();
        c.paused = step.paused;
        if (progress >= c.durationMs) {
          // Au dernier moment, les conditions doivent toujours tenir (un drapeau requis a pu être repris).
          const all = await this.rows(c.gameId);
          const owners = new Map(all.map((r) => [r.id, r.ownerTeamId]));
          const refusal = captureRefusal(toFlag(flag, false), c.teamId, (id) => owners.get(id), false);
          if (refusal) {
            await this.endCapture(c.flagId, 'cancelled', refusal === 'FLAG_PREREQUISITES' ? 'prerequisites' : 'flag');
            continue;
          }
          this.captures.delete(c.flagId);
          await this.take(flag, c.teamId, c.membershipId, now);
          this.captures.set(c.flagId, c);
          await this.endCapture(c.flagId, 'captured', null);
          continue;
        }
        if (changed) this.emitCapture(c);
      }
    } finally {
      this.ticking = false;
    }
  }

  /* ---------- QR réutilisables ---------- */

  /** QR des orgas de la partie : ceux de chacun resservent dans toutes ses parties. */
  async tags(gameId: string, extraAccountId?: string): Promise<FlagTag[]> {
    const orgas = (await this.db.select({ id: gameOrgas.accountId }).from(gameOrgas).where(eq(gameOrgas.gameId, gameId))).map((o) => o.id);
    const ids = [...new Set([...orgas, ...(extraAccountId ? [extraAccountId] : [])])];
    if (ids.length === 0) return [];
    const rows = await this.db.select().from(flagTags).where(inArray(flagTags.accountId, ids)).orderBy(asc(flagTags.name), asc(flagTags.createdAt));
    return rows.map((r) => ({ id: r.id, name: r.name, code: r.code, createdAt: r.createdAt.toISOString() }));
  }

  async createTag(accountId: string, name: string): Promise<FlagTag> {
    for (let attempt = 0; ; attempt++) {
      try {
        const [r] = await this.db.insert(flagTags).values({ accountId, name, code: newCode() }).returning();
        return { id: r!.id, name: r!.name, code: r!.code, createdAt: r!.createdAt.toISOString() };
      } catch (err) {
        // Code déjà pris (rarissime) : on en tire un autre.
        if (attempt >= 3) throw err;
      }
    }
  }

  async renameTag(accountId: string, tagId: string, name: string): Promise<void> {
    const [r] = await this.db.update(flagTags).set({ name }).where(and(eq(flagTags.id, tagId), eq(flagTags.accountId, accountId))).returning();
    if (!r) throw notFound('QR introuvable (seul celui qui l\'a créé peut le modifier).');
  }

  async deleteTag(accountId: string, tagId: string): Promise<void> {
    const [r] = await this.db.delete(flagTags).where(and(eq(flagTags.id, tagId), eq(flagTags.accountId, accountId))).returning();
    if (!r) throw notFound('QR introuvable (seul celui qui l\'a créé peut le supprimer).');
  }

  /** Drapeau visé par un perk de drapeau : il doit être à l'équipe qui lance. */
  async ownedFlag(gameId: string, flagId: string, teamId: string): Promise<FlagRow> {
    const [r] = await this.db.select().from(flags).where(and(eq(flags.id, flagId), eq(flags.gameId, gameId), eq(flags.ownerTeamId, teamId)));
    if (!r) throw new HttpError(409, 'FLAG_NOT_OWNED', 'Ce perk se lance sur un drapeau tenu par votre équipe.');
    return r;
  }
}
