import { and, asc, eq, isNull, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  canCreateUnit,
  canManageUnit,
  canPlaceMember,
  canRestructureUnit,
  LEVEL,
  leaderLevelFor,
  wouldCreateCycle,
  type ChatActor,
  type LiveMember,
  type LiveUnit,
  type OrbatActor,
  type UnitPatch,
} from '@bse/shared';
import { memberships, players, units } from '../db/schema.js';
import { forbidden, HttpError, notFound } from '../errors.js';
import { memberAudience, rooms } from '../live/rooms.js';
import { loadLiveMember } from '../live/snapshot.js';

const toLiveUnit = (u: typeof units.$inferSelect): LiveUnit => ({
  id: u.id,
  teamId: u.teamId,
  parentId: u.parentId,
  kind: u.kind,
  name: u.name,
  radioFrequency: u.radioFrequency,
  leaderMembershipId: u.leaderMembershipId,
  symbol: u.symbol,
  color: u.color,
});

const NOT_ALLOWED = 'Cette unité n\'est pas sous vos ordres.';

const orbatActor = (a: ChatActor): OrbatActor =>
  a.kind === 'orga' ? { kind: 'orga' } : { kind: 'member', teamId: a.teamId, unitId: a.unitId, level: a.level };

export interface NewUnit {
  teamId: string;
  parentId: string | null;
  kind: string;
  name: string;
  radioFrequency: string | null;
  symbol?: string;
  color?: string | null;
}

/**
 * ORBAT (§4.9) : unités, chefs, placement des joueurs. L'orga et la
 * hiérarchie passent par les mêmes règles pures (shared/orbat.ts).
 *
 * Quand le grade ou l'unité d'un joueur change, ses connexions temps réel
 * sont coupées par le serveur : le client se reconnecte aussitôt avec ses
 * nouveaux droits et rejoint les bonnes rooms (useLiveGame).
 */
export class OrbatService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  async teamUnits(teamId: string): Promise<LiveUnit[]> {
    const rows = await this.db.select().from(units).where(eq(units.teamId, teamId)).orderBy(asc(units.createdAt));
    return rows.map(toLiveUnit);
  }

  async gameUnits(gameId: string): Promise<LiveUnit[]> {
    const rows = await this.db.select().from(units).where(eq(units.gameId, gameId)).orderBy(asc(units.createdAt));
    return rows.map(toLiveUnit);
  }

  private async broadcastUnits(gameId: string, teamId: string) {
    this.app.io.to([rooms.team(teamId), rooms.orga(gameId)]).emit('units:changed', { teamId, units: await this.teamUnits(teamId) });
  }

  /** Après un changement de grade ou d'unité : diffusion, puis reconnexion forcée du joueur. */
  private async memberChanged(gameId: string, membershipIds: string[]) {
    for (const id of membershipIds) {
      this.app.zones.forgetMember(id);
      this.app.stances.forget(id);
    }
    for (const id of new Set(membershipIds)) {
      const live = await loadLiveMember(this.db, this.app.live.presence, id);
      if (live) this.app.io.to(memberAudience(gameId, live.teamId, id)).emit('member:updated', live);
      this.app.io.in(rooms.player(id)).disconnectSockets();
    }
  }

  private async loadUnit(gameId: string, unitId: string) {
    const [u] = await this.db.select().from(units).where(and(eq(units.id, unitId), eq(units.gameId, gameId)));
    if (!u) throw notFound('Unité introuvable.');
    return u;
  }

  async create(gameId: string, actor: ChatActor, input: NewUnit): Promise<LiveUnit> {
    const all = await this.gameUnits(gameId);
    if (input.parentId) {
      const parent = all.find((u) => u.id === input.parentId);
      if (!parent || parent.teamId !== input.teamId) throw new HttpError(400, 'VALIDATION', 'L\'unité parente doit appartenir à la même équipe.');
    }
    if (!canCreateUnit(orbatActor(actor), all, input.teamId, input.parentId)) throw forbidden(NOT_ALLOWED);
    const [unit] = await this.db
      .insert(units)
      .values({ gameId, teamId: input.teamId, parentId: input.parentId, kind: input.kind, name: input.name, radioFrequency: input.radioFrequency, symbol: input.symbol ?? 'infantry', color: input.color ?? null })
      .returning();
    await this.broadcastUnits(gameId, input.teamId);
    return toLiveUnit(unit!);
  }

  async patch(gameId: string, actor: ChatActor, unitId: string, patch: UnitPatch): Promise<LiveUnit> {
    const unit = await this.loadUnit(gameId, unitId);
    const all = await this.gameUnits(gameId);
    const who = orbatActor(actor);
    if (!canManageUnit(who, all, unitId)) throw forbidden(NOT_ALLOWED);

    if (patch.parentId !== undefined && patch.parentId !== unit.parentId) {
      if (!canRestructureUnit(who, all, unitId)) throw forbidden('Vous ne pouvez pas déplacer votre propre unité.');
      if (patch.parentId === null) {
        if (who.kind !== 'orga' && (who.level ?? LEVEL.player) > LEVEL.commander) throw forbidden(NOT_ALLOWED);
      } else {
        const parent = all.find((u) => u.id === patch.parentId);
        if (!parent || parent.teamId !== unit.teamId) throw new HttpError(400, 'VALIDATION', 'L\'unité parente doit appartenir à la même équipe.');
        if (!canManageUnit(who, all, parent.id)) throw forbidden(NOT_ALLOWED);
        if (wouldCreateCycle(all, unitId, parent.id)) throw new HttpError(400, 'VALIDATION', 'Une unité ne peut pas être placée sous elle-même.');
      }
    }

    const changedMembers: string[] = [];
    const kind = patch.kind ?? unit.kind;
    if (patch.leaderMembershipId !== undefined && patch.leaderMembershipId !== unit.leaderMembershipId) {
      // Nommer un chef, c'est lui donner le grade de la fonction : il faut être au-dessus.
      if (who.kind !== 'orga' && (who.level ?? LEVEL.player) >= leaderLevelFor(kind)) throw forbidden('Votre grade ne permet pas de nommer ce chef.');
      if (patch.leaderMembershipId) {
        const [m] = await this.db
          .select()
          .from(memberships)
          .where(and(eq(memberships.id, patch.leaderMembershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
        if (!m || m.unitId !== unitId) throw new HttpError(400, 'VALIDATION', 'Le chef doit faire partie de l\'unité.');
        if (m.level > leaderLevelFor(kind)) {
          await this.db.update(memberships).set({ level: leaderLevelFor(kind) }).where(eq(memberships.id, m.id));
        }
        changedMembers.push(m.id);
      }
      if (unit.leaderMembershipId) changedMembers.push(...(await this.stepDown(unit.leaderMembershipId, unitId, unit.kind)));
    }

    const [saved] = await this.db.update(units).set(patch).where(eq(units.id, unitId)).returning();
    await this.broadcastUnits(gameId, unit.teamId);
    await this.memberChanged(gameId, changedMembers);
    return toLiveUnit(saved!);
  }

  /**
   * Un chef quitte sa fonction : il redevient joueur s'il n'avait que le
   * grade de cette fonction et ne commande rien d'autre.
   */
  private async stepDown(membershipId: string, unitId: string, kind: string): Promise<string[]> {
    const [m] = await this.db.select().from(memberships).where(eq(memberships.id, membershipId));
    if (!m) return [];
    const [other] = await this.db
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.leaderMembershipId, membershipId), ne(units.id, unitId)))
      .limit(1);
    if (other || m.level !== leaderLevelFor(kind)) return [];
    await this.db.update(memberships).set({ level: LEVEL.player }).where(eq(memberships.id, membershipId));
    return [membershipId];
  }

  /** Supprime une unité : ses sous-unités remontent d'un cran, ses joueurs deviennent sans unité. */
  async remove(gameId: string, actor: ChatActor, unitId: string): Promise<void> {
    const unit = await this.loadUnit(gameId, unitId);
    const all = await this.gameUnits(gameId);
    if (!canRestructureUnit(orbatActor(actor), all, unitId)) throw forbidden(NOT_ALLOWED);
    const members = await this.db.select({ id: memberships.id }).from(memberships).where(eq(memberships.unitId, unitId));
    const changed = unit.leaderMembershipId ? await this.stepDown(unit.leaderMembershipId, unitId, unit.kind) : [];
    await this.db.transaction(async (tx) => {
      await tx.update(units).set({ parentId: unit.parentId }).where(eq(units.parentId, unitId));
      await tx.update(memberships).set({ unitId: null }).where(eq(memberships.unitId, unitId));
      await tx.delete(units).where(eq(units.id, unitId));
    });
    await this.broadcastUnits(gameId, unit.teamId);
    await this.memberChanged(gameId, [...changed, ...members.map((m) => m.id)]);
  }

  /** Change la fonction d'un subordonné (D121) : mêmes droits que pour le placer là où il est. */
  async setRole(gameId: string, actor: ChatActor, membershipId: string, individualRole: LiveMember['individualRole']): Promise<void> {
    const [m] = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
    if (!m || (actor.kind === 'member' && actor.teamId !== m.teamId)) throw notFound('Joueur introuvable.');
    if (!canPlaceMember(orbatActor(actor), await this.gameUnits(gameId), m, m.unitId)) throw forbidden('Ce joueur n\'est pas sous vos ordres.');
    await this.db.update(players).set({ individualRole }).where(eq(players.id, m.playerId));
    const live = await loadLiveMember(this.db, this.app.live.presence, membershipId);
    if (live) this.app.io.to(memberAudience(gameId, live.teamId, membershipId)).emit('member:updated', live);
  }

  /** Place un joueur dans une unité (ou le laisse sans unité). */
  async placeMember(gameId: string, actor: ChatActor, membershipId: string, unitId: string | null): Promise<void> {
    const [m] = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.id, membershipId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
    if (!m) throw notFound('Joueur introuvable.');
    const all = await this.gameUnits(gameId);
    if (unitId) {
      const target = all.find((u) => u.id === unitId);
      if (!target || target.teamId !== m.teamId) throw new HttpError(400, 'VALIDATION', 'L\'unité doit appartenir à l\'équipe du joueur.');
    }
    // Un membre ne voit pas les joueurs des autres équipes : même réponse que s'ils n'existaient pas.
    if (actor.kind === 'member' && actor.teamId !== m.teamId) throw notFound('Joueur introuvable.');
    if (!canPlaceMember(orbatActor(actor), all, m, unitId)) throw forbidden(NOT_ALLOWED);
    if (m.unitId === unitId) return;

    const changed = [membershipId];
    // Un chef qui change d'unité quitte sa fonction.
    const led = await this.db.select().from(units).where(eq(units.leaderMembershipId, membershipId));
    for (const u of led) {
      await this.db.update(units).set({ leaderMembershipId: null }).where(eq(units.id, u.id));
      changed.push(...(await this.stepDown(membershipId, u.id, u.kind)));
    }
    await this.db.update(memberships).set({ unitId }).where(eq(memberships.id, membershipId));
    if (led.length > 0 && m.teamId) await this.broadcastUnits(gameId, m.teamId);
    await this.memberChanged(gameId, changed);
  }
}
