import { randomInt } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, lte, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  captureRefusal,
  FLAG_CODE_ALPHABET,
  FLAG_CODE_LENGTH,
  flagCodeFromText,
  prerequisitesCycle,
  type CaptureRefusal,
  type ErrorCode,
  type Flag,
  type FlagInput,
  type FlagPatch,
  type FlagTag,
} from '@bse/shared';
import { flags, flagTags, gameOrgas, games, perkActivations, teams } from '../db/schema.js';
import { modesOf } from '../access/games.js';
import { HttpError, notFound } from '../errors.js';
import { logEvent } from '../live/journal.js';
import { rooms } from '../live/rooms.js';

type FlagRow = typeof flags.$inferSelect;
type Viewer = { kind: 'orga' } | { kind: 'member'; teamId: string | null };

const REFUSALS: Record<CaptureRefusal, [number, ErrorCode, string]> = {
  FLAG_OWN: [409, 'FLAG_OWN', 'Ce drapeau est déjà à votre équipe.'],
  FLAG_LOCKED: [409, 'FLAG_LOCKED', 'Ce drapeau est verrouillé : impossible de le prendre pour l\'instant.'],
  FLAG_PREREQUISITES: [409, 'FLAG_PREREQUISITES', 'Votre équipe doit d\'abord tenir les drapeaux qui y mènent.'],
};

/** Vue d'un drapeau ; le QR (tagId) n'est montré qu'aux orgas. */
export function toFlag(r: FlagRow, orga: boolean): Flag {
  return {
    id: r.id,
    gameId: r.gameId,
    name: r.name,
    position: [r.lon, r.lat],
    ownerTeamId: r.ownerTeamId,
    orgaLocked: r.orgaLocked,
    prerequisites: { flagIds: r.prerequisites?.flagIds ?? [], mode: r.prerequisites?.mode === 'any' ? 'any' : 'all' },
    tagId: orga ? r.tagId : null,
    hasQr: r.tagId !== null,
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

  /** Vérifie équipe, conditions (pas de boucle) et QR d'un drapeau de cette partie. */
  private async validate(gameId: string, flagId: string | null, v: { ownerTeamId?: string | null; prerequisites?: { flagIds?: string[] }; tagId?: string | null }) {
    if (v.ownerTeamId) {
      const [t] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, v.ownerTeamId), eq(teams.gameId, gameId)));
      if (!t) throw new HttpError(400, 'VALIDATION', 'Équipe inconnue dans cette partie.');
    }
    if (v.prerequisites) {
      const all = await this.rows(gameId);
      const known = new Set(all.map((r) => r.id));
      const ids = v.prerequisites.flagIds ?? [];
      if (ids.some((id) => !known.has(id) || id === flagId)) throw new HttpError(400, 'VALIDATION', 'Condition sur un drapeau inconnu.');
      if (flagId && prerequisitesCycle(flagId, ids, new Map(all.map((r) => [r.id, r.prerequisites?.flagIds ?? []])))) {
        throw new HttpError(400, 'VALIDATION', 'Ces conditions tournent en rond : un drapeau dépendrait de lui-même.');
      }
    }
    if (v.tagId) {
      const tags = await this.tags(gameId);
      if (!tags.some((t) => t.id === v.tagId)) throw new HttpError(400, 'VALIDATION', 'QR inconnu.');
      const [used] = await this.db.select({ id: flags.id }).from(flags).where(and(eq(flags.gameId, gameId), eq(flags.tagId, v.tagId), flagId ? ne(flags.id, flagId) : undefined));
      if (used) throw new HttpError(409, 'CONFLICT', 'Ce QR sert déjà à un autre drapeau de la partie.');
    }
  }

  async create(gameId: string, input: Required<FlagInput>): Promise<Flag> {
    await this.validate(gameId, null, input);
    const [row] = await this.db
      .insert(flags)
      .values({
        gameId,
        name: input.name,
        lon: input.position[0],
        lat: input.position[1],
        ownerTeamId: input.ownerTeamId,
        orgaLocked: input.orgaLocked,
        prerequisites: { flagIds: input.prerequisites.flagIds ?? [], mode: input.prerequisites.mode ?? 'all' },
        tagId: input.tagId,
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
    await this.validate(gameId, flagId, patch);
    const ownerChanged = patch.ownerTeamId !== undefined && patch.ownerTeamId !== cur.ownerTeamId;
    const [row] = await this.db
      .update(flags)
      .set({
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.position ? { lon: patch.position[0], lat: patch.position[1] } : {}),
        ...(patch.ownerTeamId !== undefined ? { ownerTeamId: patch.ownerTeamId } : {}),
        ...(patch.orgaLocked !== undefined ? { orgaLocked: patch.orgaLocked } : {}),
        ...(patch.prerequisites ? { prerequisites: patch.prerequisites } : {}),
        ...(patch.tagId !== undefined ? { tagId: patch.tagId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(flags.id, flagId))
      .returning();
    if (ownerChanged) await this.endPerksOfOthers(row!);
    await this.journal(row!, 'flag_updated');
    await this.broadcast(row!);
    return toFlag(row!, true);
  }

  async remove(gameId: string, flagId: string): Promise<void> {
    const [row] = await this.db.delete(flags).where(and(eq(flags.id, flagId), eq(flags.gameId, gameId))).returning();
    if (!row) throw notFound('Drapeau introuvable.');
    // Les autres drapeaux ne dépendent plus de lui.
    for (const r of await this.rows(gameId)) {
      const ids = r.prerequisites?.flagIds ?? [];
      if (ids.includes(flagId)) await this.update(gameId, r.id, { prerequisites: { flagIds: ids.filter((x) => x !== flagId), mode: r.prerequisites.mode } });
    }
    await logEvent(this.app, { gameId, type: 'flag_deleted', payload: { flagId, name: row.name }, visibleToTeamIds: await this.teamIds(gameId) });
    this.app.io.to(rooms.game(gameId)).emit('flag:removed', { id: flagId });
  }

  /** Un verrou (perk) est-il actif sur ce drapeau ? Un verrou brouillé ne protège plus. */
  async perkLocked(flagId: string, now = Date.now()): Promise<boolean> {
    const at = new Date(now);
    const [lock] = await this.db
      .select({ id: perkActivations.id })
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
      .limit(1);
    return Boolean(lock);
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

  /** Capture par un joueur sur le terrain : le QR scanné prouve qu'il est au drapeau. */
  async capture(gameId: string, actor: { membershipId: string; teamId: string | null }, flagId: string, text: string, now = Date.now()): Promise<Flag> {
    const [game] = await this.db.select({ status: games.status, settings: games.settings }).from(games).where(eq(games.id, gameId));
    if (!modesOf(game?.settings).includes('flags')) throw new HttpError(409, 'MODE_DISABLED', 'La capture de drapeaux n\'est pas activée dans cette partie.');
    if (game?.status !== 'running') throw new HttpError(409, 'GAME_NOT_RUNNING', 'La partie n\'est pas en cours.');
    if (!actor.teamId) throw new HttpError(403, 'FORBIDDEN', 'Vous n\'êtes dans aucune équipe.');
    if (this.locks.has(flagId)) throw new HttpError(409, 'FLAG_LOCKED', 'Capture déjà en cours sur ce drapeau.');
    this.locks.add(flagId);
    try {
      const all = await this.rows(gameId);
      const flag = all.find((r) => r.id === flagId);
      if (!flag) throw notFound('Drapeau introuvable.');
      const code = flagCodeFromText(text);
      const [tag] = code && flag.tagId ? await this.db.select({ code: flagTags.code }).from(flagTags).where(eq(flagTags.id, flag.tagId)) : [];
      if (!tag || tag.code !== code) throw new HttpError(400, 'FLAG_CODE', 'Ce QR n\'est pas celui de ce drapeau.');
      const owners = new Map(all.map((r) => [r.id, r.ownerTeamId]));
      const refusal = captureRefusal(toFlag(flag, false), actor.teamId, (id) => owners.get(id), await this.perkLocked(flagId, now));
      if (refusal) throw new HttpError(...REFUSALS[refusal]);
      const [row] = await this.db.update(flags).set({ ownerTeamId: actor.teamId, capturedAt: new Date(now), updatedAt: new Date(now) }).where(eq(flags.id, flagId)).returning();
      await this.endPerksOfOthers(row!);
      await logEvent(this.app, {
        gameId,
        type: 'flag_captured',
        payload: { flagId, name: row!.name, teamId: actor.teamId, fromTeamId: flag.ownerTeamId, membershipId: actor.membershipId, flag: toFlag(row!, false) },
        visibleToTeamIds: await this.teamIds(gameId),
        isKeyEvent: true,
      });
      await this.broadcast(row!);
      return toFlag(row!, false);
    } finally {
      this.locks.delete(flagId);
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
