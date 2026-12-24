import { and, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  disabledFeaturesOf,
  canEditObject,
  canSeeObject,
  objectStyleWithDefaults,
  type CreateMapObject,
  type MapObject,
  type MapObjectStyle,
  type ObjectActor,
  type ObjectFacts,
  type UpdateMapObject,
  type UnitNode,
  cleanText,
  sandboxBlockedOf,
  sandboxCanDraw,
  sandboxCanEdit,
} from '@bse/shared';
import type { Db } from '../db/client.js';
import { games, mapObjectHistory, mapObjects, memberships, players, teams, units } from '../db/schema.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';

/**
 * Marqueurs et dessins (§4.5). Visibilité et droits viennent des règles pures
 * de @bse/shared ; la diffusion suit les mêmes règles via les rooms.
 */

const columns = {
  id: mapObjects.id,
  gameId: mapObjects.gameId,
  kind: mapObjects.kind,
  geometry: sql<MapObject['geometry']>`ST_AsGeoJSON(${mapObjects.geometry})::json`,
  style: mapObjects.style,
  label: mapObjects.label,
  comment: mapObjects.comment,
  shareScope: mapObjects.shareScope,
  teamId: mapObjects.teamId,
  unitId: mapObjects.unitId,
  recipientMembershipId: mapObjects.recipientMembershipId,
  ownerMembershipId: mapObjects.ownerMembershipId,
  ownerName: sql<string | null>`coalesce(${players.callsign}, ${players.nickname})`,
  ownerLevel: memberships.level,
  ownerUnitId: memberships.unitId,
  createdAt: mapObjects.createdAt,
  updatedAt: mapObjects.updatedAt,
  deletedAt: mapObjects.deletedAt,
};

type Row = {
  [K in keyof typeof columns]: unknown;
};

export interface StoredObject {
  object: MapObject;
  facts: ObjectFacts;
  ownerUnitId: string | null;
  deleted: boolean;
}

function toStored(r: Row): StoredObject {
  const object: MapObject = {
    id: r.id as string,
    gameId: r.gameId as string,
    kind: r.kind as MapObject['kind'],
    geometry: r.geometry as MapObject['geometry'],
    style: objectStyleWithDefaults(r.style),
    label: r.label as string,
    comment: r.comment as string,
    shareScope: r.shareScope as MapObject['shareScope'],
    teamId: (r.teamId as string | null) ?? null,
    unitId: (r.unitId as string | null) ?? null,
    recipientMembershipId: (r.recipientMembershipId as string | null) ?? null,
    ownerMembershipId: (r.ownerMembershipId as string | null) ?? null,
    ownerName: (r.ownerName as string | null) ?? 'Orga',
    createdAt: (r.createdAt as Date).toISOString(),
    updatedAt: (r.updatedAt as Date).toISOString(),
  };
  return {
    object,
    facts: { ...object, ownerLevel: (r.ownerLevel as number | null) ?? null },
    ownerUnitId: (r.ownerUnitId as string | null) ?? null,
    deleted: r.deletedAt !== null,
  };
}

const baseQuery = (db: Db) =>
  db
    .select(columns)
    .from(mapObjects)
    .leftJoin(memberships, eq(memberships.id, mapObjects.ownerMembershipId))
    .leftJoin(players, eq(players.id, memberships.playerId));

export async function loadUnits(db: Db, gameId: string): Promise<UnitNode[]> {
  return db.select({ id: units.id, parentId: units.parentId }).from(units).where(eq(units.gameId, gameId));
}

/** Les rooms qui ont le droit de voir l'objet : toujours les orgas et le propriétaire. */
export function objectAudience(o: MapObject): string[] {
  if (o.shareScope === 'all') return [rooms.game(o.gameId)];
  const list = [rooms.orga(o.gameId)];
  if (o.ownerMembershipId) list.push(rooms.player(o.ownerMembershipId));
  if (o.shareScope === 'team' && o.teamId) list.push(rooms.team(o.teamId));
  if (o.shareScope === 'unit' && o.unitId) list.push(rooms.unit(o.unitId));
  if (o.shareScope === 'player' && o.recipientMembershipId) list.push(rooms.player(o.recipientMembershipId));
  return list;
}

export class ObjectService {
  constructor(private readonly app: FastifyInstance) {}

  private get db() {
    return this.app.db;
  }

  async list(gameId: string, actor: ObjectActor): Promise<MapObject[]> {
    const rows = (await baseQuery(this.db).where(and(eq(mapObjects.gameId, gameId), isNull(mapObjects.deletedAt)))).map(toStored);
    const unitList = await loadUnits(this.db, gameId);
    return rows.filter((r) => canSeeObject(actor, r.facts, unitList)).map((r) => r.object);
  }

  /**
   * Une photo (D64) se voit si l'on voit un objet qui la porte. L'orga la voit
   * aussi sur un objet supprimé (replay) ; l'auteur voit toujours la sienne.
   */
  async canSeePhoto(gameId: string, photoId: string, actor: ObjectActor): Promise<boolean> {
    if (actor.kind === 'orga') return true;
    const rows = (await baseQuery(this.db).where(and(eq(mapObjects.gameId, gameId), sql`${mapObjects.style}->>'photoId' = ${photoId}`, isNull(mapObjects.deletedAt)))).map(toStored);
    if (!rows.length) return false;
    const unitList = await loadUnits(this.db, gameId);
    return rows.some((r) => canSeeObject(actor, r.facts, unitList));
  }

  /** Un objet visible par l'appelant (signalement, D108) ; null sinon. */
  async visible(gameId: string, id: string, actor: ObjectActor): Promise<MapObject | null> {
    const stored = await this.find(id);
    if (!stored || stored.deleted || stored.object.gameId !== gameId) return null;
    return canSeeObject(actor, stored.facts, await loadUnits(this.db, gameId)) ? stored.object : null;
  }

  private async find(id: string): Promise<StoredObject | null> {
    const [row] = await baseQuery(this.db).where(eq(mapObjects.id, id));
    return row ? toStored(row) : null;
  }

  private async history(o: MapObject, action: 'create' | 'update' | 'delete', actor: ObjectActor, accountId: string | null) {
    await this.db.insert(mapObjectHistory).values({
      objectId: o.id,
      gameId: o.gameId,
      action,
      actorMembershipId: actor.kind === 'member' ? actor.membershipId : null,
      actorAccountId: accountId,
      snapshot: o as unknown as Record<string, unknown>,
    });
  }

  private async checkRecipient(gameId: string, teamId: string | null, recipientId: string | null) {
    if (!recipientId) return;
    const [r] = await this.db
      .select({ teamId: memberships.teamId })
      .from(memberships)
      .where(and(eq(memberships.id, recipientId), eq(memberships.gameId, gameId), isNull(memberships.removedAt)));
    // On ne partage qu'avec un membre de sa propre équipe.
    if (!r || r.teamId !== teamId) throw new HttpError(400, 'VALIDATION', 'Destinataire introuvable dans votre équipe.');
  }

  /**
   * Portée d'un objet de l'orga (préparation de la carte) : orgas seulement,
   * une équipe de la partie, ou toutes. Rend l'équipe retenue.
   */
  private async orgaTarget(gameId: string, scope: string, teamId: string | null): Promise<string | null> {
    if (scope === 'self' || scope === 'all') return null;
    if (scope !== 'team') throw new HttpError(400, 'VALIDATION', 'L\'orga partage avec une équipe, toutes, ou les orgas seulement.');
    if (!teamId) throw new HttpError(400, 'VALIDATION', 'Choisissez l\'équipe destinataire.');
    const [t] = await this.db.select({ id: teams.id }).from(teams).where(and(eq(teams.id, teamId), eq(teams.gameId, gameId)));
    if (!t) throw new HttpError(400, 'VALIDATION', 'Équipe introuvable dans cette partie.');
    return teamId;
  }

  /** Pose (§4.5). Un renvoi du même id par le même auteur rend l'objet existant (file hors ligne). */
  async create(gameId: string, actor: ObjectActor, accountId: string | null, input: CreateMapObject & { id: string }): Promise<MapObject> {
    const isOrga = actor.kind === 'orga';
    const existing = await this.find(input.id);
    if (existing) {
      const mine = isOrga ? existing.object.ownerMembershipId === null : existing.object.ownerMembershipId === actor.membershipId;
      if (existing.object.gameId === gameId && mine) return existing.object;
      throw conflict('Identifiant déjà utilisé.');
    }
    const scope = input.shareScope ?? 'team';
    let teamId: string | null;
    let unitId: string | null;
    if (isOrga) {
      teamId = await this.orgaTarget(gameId, scope, input.teamId ?? null);
      unitId = null;
    } else {
      // Profils d'options (D95) : l'orga peut retirer les marqueurs ou les photos aux joueurs.
      const [g] = await this.db.select({ settings: games.settings, kind: games.kind }).from(games).where(eq(games.id, gameId));
      if (g?.kind === 'sandbox' && !sandboxCanDraw(actor.level, input.kind, sandboxBlockedOf(g.settings))) throw forbidden('L\'hôte du sandbox a bloqué cette option.');
      const off = g?.kind === 'sandbox' ? [] : disabledFeaturesOf(g?.settings);
      if (off.includes(input.kind === 'photo' ? 'photos' : 'markers')) throw forbidden(input.kind === 'photo' ? 'L\'orga a retiré les photos dans cette partie.' : 'L\'orga a retiré les marqueurs et dessins dans cette partie.');
      if (scope === 'all') throw new HttpError(400, 'VALIDATION', 'Le partage à toutes les équipes est réservé à l\'orga.');
      await this.checkRecipient(gameId, actor.teamId, input.recipientMembershipId ?? null);
      if (scope === 'unit' && !actor.unitId) throw new HttpError(400, 'VALIDATION', 'Vous n\'êtes dans aucune escouade.');
      teamId = actor.teamId;
      unitId = actor.unitId;
    }
    await this.db.insert(mapObjects).values({
      id: input.id,
      gameId,
      kind: input.kind,
      geometry: input.geometry,
      style: input.style as Record<string, unknown>,
      label: cleanText(input.label ?? ''),
      comment: cleanText(input.comment ?? ''),
      shareScope: scope,
      teamId,
      unitId,
      recipientMembershipId: isOrga ? null : (input.recipientMembershipId ?? null),
      ownerMembershipId: isOrga ? null : actor.membershipId,
    });
    const stored = (await this.find(input.id))!;
    await this.history(stored.object, 'create', actor, accountId);
    this.app.io.to(objectAudience(stored.object)).emit('object:upserted', stored.object);
    return stored.object;
  }

  private async editable(gameId: string, id: string, actor: ObjectActor): Promise<StoredObject> {
    const stored = await this.find(id);
    // Introuvable et invisible se confondent : on ne révèle pas l'existence d'un objet caché.
    const unitList = await loadUnits(this.db, gameId);
    if (!stored || stored.deleted || stored.object.gameId !== gameId || !canSeeObject(actor, stored.facts, unitList)) {
      throw notFound('Objet introuvable.');
    }
    const [sandbox] = actor.kind === 'member' ? await this.db.select({ settings: games.settings }).from(games).where(and(eq(games.id, gameId), eq(games.kind, 'sandbox'))) : [];
    const allowed = actor.kind === 'member' && sandbox ? sandboxCanEdit(actor, stored.object, sandboxBlockedOf(sandbox.settings)) : canEditObject(actor, stored.facts, stored.ownerUnitId, unitList);
    if (!allowed) throw forbidden('Vous ne pouvez pas modifier cet objet.');
    return stored;
  }

  async update(gameId: string, id: string, actor: ObjectActor, accountId: string | null, patch: UpdateMapObject): Promise<MapObject> {
    const before = await this.editable(gameId, id, actor);
    const scope = patch.shareScope ?? before.object.shareScope;
    const recipient = patch.recipientMembershipId !== undefined ? patch.recipientMembershipId : before.object.recipientMembershipId;
    // Objet de l'orga : seule sa portée orga (équipe choisie) est possible ; un joueur ne partage jamais à tous.
    const orgaObject = before.object.ownerMembershipId === null;
    let teamId = before.object.teamId;
    if (orgaObject) {
      if (actor.kind !== 'orga' && (patch.shareScope !== undefined || patch.teamId !== undefined)) throw forbidden('Seul l\'orga repartage cet objet.');
      teamId = await this.orgaTarget(gameId, scope, patch.teamId !== undefined ? patch.teamId : before.object.teamId);
    } else if (scope === 'all') {
      throw new HttpError(400, 'VALIDATION', 'Le partage à toutes les équipes est réservé à l\'orga.');
    }
    if ((scope === 'player') !== (recipient !== null)) {
      throw new HttpError(400, 'VALIDATION', 'Un destinataire est requis pour un partage à une personne, et seulement dans ce cas.');
    }
    if (scope === 'unit' && !before.object.unitId) throw new HttpError(400, 'VALIDATION', 'Le propriétaire n\'est dans aucune escouade.');
    await this.checkRecipient(gameId, before.object.teamId, scope === 'player' ? recipient : null);
    const style = { ...before.object.style, ...(patch.style ?? {}) };
    if (before.object.kind === 'circle' && !(Number(style.radius) > 0)) throw new HttpError(400, 'VALIDATION', 'Un cercle a besoin d\'un rayon.');
    if (patch.geometry && patch.geometry.type !== before.object.geometry.type) throw new HttpError(400, 'VALIDATION', 'Géométrie incompatible avec le type.');

    await this.db
      .update(mapObjects)
      .set({
        ...(patch.geometry ? { geometry: patch.geometry } : {}),
        style,
        ...(patch.label !== undefined ? { label: cleanText(patch.label) } : {}),
        ...(patch.comment !== undefined ? { comment: cleanText(patch.comment) } : {}),
        shareScope: scope,
        teamId,
        recipientMembershipId: scope === 'player' ? recipient : null,
        updatedAt: new Date(),
      })
      .where(eq(mapObjects.id, id));
    const after = (await this.find(id))!;
    await this.history(after.object, 'update', actor, accountId);
    const audience = objectAudience(after.object);
    // Ceux qui le voyaient et ne le voient plus reçoivent un retrait ; les autres, la nouvelle version.
    this.app.io.to(objectAudience(before.object)).except(audience).emit('object:removed', { id });
    this.app.io.to(audience).emit('object:upserted', after.object);
    return after.object;
  }

  async remove(gameId: string, id: string, actor: ObjectActor, accountId: string | null): Promise<void> {
    const stored = await this.editable(gameId, id, actor);
    await this.db.update(mapObjects).set({ deletedAt: new Date(), updatedAt: new Date() }).where(eq(mapObjects.id, id));
    await this.history(stored.object, 'delete', actor, accountId);
    this.app.io.to(objectAudience(stored.object)).emit('object:removed', { id });
  }
}
