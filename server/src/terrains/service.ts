import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  brRulesOf,
  createMapObjectSchema,
  createOverlaySchema,
  flagInputSchema,
  remapIds,
  terrainDataSchema,
  zoneInputSchema,
  type ApplyTerrainResult,
  type PerkId,
  type Terrain,
  type TerrainData,
  type TerrainSummary,
} from '@bse/shared';
import type { Db } from '../db/client.js';
import { flags, flagTags, games, mapObjects, perkGrants, ranks, teams, terrains, units, zones } from '../db/schema.js';
import { HttpError, notFound } from '../errors.js';
import { rooms } from '../live/rooms.js';

/** Réglages de partie repris par un terrain ; la liaison BravoSierraMortar (une session de jeu) n'en fait pas partie. */
const SETTING_KEYS = ['aggregationZoom', 'quickMessages', 'modes', 'flagRules', 'escortRules', 'rushRules', 'brRules', 'commandRules', 'disabledFeatures'] as const;

type Row = typeof terrains.$inferSelect;

function summary(row: Row): TerrainSummary {
  const data = row.data as unknown as TerrainData;
  return {
    id: row.id,
    name: row.name,
    teams: data.teams.map((t) => t.name),
    counts: { objects: data.objects.length, zones: data.zones.length, flags: data.flags.length, units: data.units.length },
    modes: Array.isArray(data.settings.modes) ? (data.settings.modes as string[]) : [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Terrains enregistrés (D96). Enregistrer lit la partie telle qu'elle est ; charger
 * passe par les services de chaque donnée (zones, drapeaux, objets, perks) pour
 * garder leurs contrôles, leur historique (replay) et leur diffusion.
 */
export class TerrainService {
  private readonly db: Db;
  constructor(private readonly app: FastifyInstance) {
    this.db = app.db;
  }

  async list(accountId: string): Promise<TerrainSummary[]> {
    const rows = await this.db.select().from(terrains).where(eq(terrains.accountId, accountId)).orderBy(desc(terrains.updatedAt));
    return rows.map(summary);
  }

  async get(accountId: string, id: string): Promise<Terrain> {
    const [row] = await this.db.select().from(terrains).where(and(eq(terrains.id, id), eq(terrains.accountId, accountId)));
    if (!row) throw notFound('Terrain introuvable.');
    return { ...summary(row), data: row.data as unknown as TerrainData };
  }

  async remove(accountId: string, id: string): Promise<void> {
    const gone = await this.db.delete(terrains).where(and(eq(terrains.id, id), eq(terrains.accountId, accountId))).returning({ id: terrains.id });
    if (!gone.length) throw notFound('Terrain introuvable.');
  }

  /** Nouveau terrain, ou remplacement du contenu d'un terrain existant du même compte. */
  async store(accountId: string, name: string, data: TerrainData, replaceId: string | null): Promise<TerrainSummary> {
    const values = { name, data: data as unknown as Record<string, unknown>, updatedAt: new Date() };
    if (replaceId) {
      const [row] = await this.db.update(terrains).set(values).where(and(eq(terrains.id, replaceId), eq(terrains.accountId, accountId))).returning();
      if (!row) throw notFound('Terrain introuvable.');
      return summary(row);
    }
    const [row] = await this.db.insert(terrains).values({ accountId, ...values }).returning();
    return summary(row!);
  }

  /** La partie telle qu'elle est, sans joueurs ni historique. */
  async snapshot(gameId: string): Promise<TerrainData> {
    const [game] = await this.db
      .select({ bounds: sql<TerrainData['bounds']>`ST_AsGeoJSON(${games.bounds})::json`, defaultBasemap: games.defaultBasemap, settings: games.settings })
      .from(games)
      .where(eq(games.id, gameId));
    if (!game) throw notFound('Partie introuvable.');
    const settings = Object.fromEntries(SETTING_KEYS.filter((k) => k in (game.settings ?? {})).map((k) => [k, game.settings[k]]));
    const teamRows = await this.db.select().from(teams).where(eq(teams.gameId, gameId)).orderBy(asc(teams.createdAt));
    const rankRows = await this.db.select({ level: ranks.level, label: ranks.label }).from(ranks).where(eq(ranks.gameId, gameId)).orderBy(asc(ranks.level));
    const unitRows = await this.db.select().from(units).where(eq(units.gameId, gameId)).orderBy(asc(units.createdAt));
    const grantRows = await this.db.select().from(perkGrants).where(eq(perkGrants.gameId, gameId));
    // Seulement ce que l'orga a posé, et pas les photos (l'image reste à la partie).
    const objectRows = await this.db
      .select({
        kind: mapObjects.kind,
        geometry: sql<TerrainData['objects'][number]['geometry']>`ST_AsGeoJSON(${mapObjects.geometry})::json`,
        style: mapObjects.style,
        label: mapObjects.label,
        comment: mapObjects.comment,
        shareScope: mapObjects.shareScope,
        teamId: mapObjects.teamId,
      })
      .from(mapObjects)
      .where(and(eq(mapObjects.gameId, gameId), isNull(mapObjects.deletedAt), isNull(mapObjects.ownerMembershipId), sql`${mapObjects.kind} <> 'photo'`))
      .orderBy(asc(mapObjects.createdAt));
    const zoneRows = await this.db
      .select({
        id: zones.id,
        name: zones.name,
        shape: zones.shape,
        type: zones.type,
        geometry: sql<TerrainData['zones'][number]['geometry']>`ST_AsGeoJSON(${zones.geometry})::json`,
        style: zones.style,
        visibility: zones.visibility,
        triggers: zones.triggers,
      })
      .from(zones)
      .where(and(eq(zones.gameId, gameId), isNull(zones.deletedAt)))
      .orderBy(asc(zones.createdAt));
    const flagRows = await this.db.select().from(flags).where(eq(flags.gameId, gameId)).orderBy(asc(flags.createdAt));
    return {
      version: 1,
      bounds: game.bounds,
      defaultBasemap: game.defaultBasemap,
      settings,
      teams: teamRows.map((t) => ({ id: t.id, name: t.name, color: t.color, defaultSidc: t.defaultSidc })),
      ranks: rankRows,
      units: unitRows.map((u) => ({ id: u.id, teamId: u.teamId, parentId: u.parentId, kind: u.kind, name: u.name, symbol: u.symbol, sidc: u.sidc, radioFrequency: u.radioFrequency, color: u.color })),
      perkGrants: grantRows.map((g) => ({ teamId: g.teamId, perkId: g.perkId, uses: g.uses, allowedLevels: g.allowedLevels, cooldownSec: g.cooldownSec, params: g.params })),
      objects: objectRows,
      zones: zoneRows,
      flags: flagRows.map((f) => ({
        id: f.id,
        name: f.name,
        lon: f.lon,
        lat: f.lat,
        ownerTeamId: f.ownerTeamId,
        orgaLocked: f.orgaLocked,
        prerequisites: f.prerequisites as Record<string, unknown>,
        tagId: f.tagId,
        value: f.value,
      })),
      overlays: await this.app.overlays.exportAll(gameId),
    };
  }

  /**
   * Charge un terrain dans une partie en brouillon. Les équipes et unités de même nom sont
   * reprises, les autres créées ; zones, drapeaux et marqueurs s'ajoutent ; réglages et
   * emprise sont remplacés. Une donnée invalide est sautée et comptée, sans tout annuler.
   */
  async apply(gameId: string, accountId: string | null, raw: TerrainData): Promise<ApplyTerrainResult> {
    const data = terrainDataSchema.parse(raw);
    const ids = new Map<string, string>();
    const skipped: string[] = [];
    const count = { teams: 0, units: 0, objects: 0, zones: 0, flags: 0, overlays: 0 };

    // Équipes : reprises par nom, sinon créées.
    const existingTeams = await this.db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.gameId, gameId));
    for (const t of data.teams) {
      const same = existingTeams.find((e) => e.name.trim().toLowerCase() === t.name.trim().toLowerCase());
      if (same) {
        ids.set(t.id, same.id);
        continue;
      }
      const [row] = await this.db.insert(teams).values({ gameId, name: t.name, color: t.color, defaultSidc: t.defaultSidc }).returning({ id: teams.id });
      ids.set(t.id, row!.id);
      count.teams++;
    }

    for (const r of data.ranks) {
      await this.db.insert(ranks).values({ gameId, level: r.level, label: r.label }).onConflictDoUpdate({ target: [ranks.gameId, ranks.level], set: { label: r.label } });
    }

    // Unités : parents d'abord ; même nom sous la même équipe = reprise.
    const existingUnits = await this.db.select({ id: units.id, teamId: units.teamId, name: units.name }).from(units).where(eq(units.gameId, gameId));
    let pending = data.units.filter((u) => ids.has(u.teamId));
    while (pending.length) {
      const ready = pending.filter((u) => !u.parentId || ids.has(u.parentId) || !data.units.some((x) => x.id === u.parentId));
      if (!ready.length) break;
      for (const u of ready) {
        const teamId = ids.get(u.teamId)!;
        const same = existingUnits.find((e) => e.teamId === teamId && e.name === u.name);
        if (same) {
          ids.set(u.id, same.id);
          continue;
        }
        const [row] = await this.db
          .insert(units)
          .values({ gameId, teamId, parentId: u.parentId ? (ids.get(u.parentId) ?? null) : null, kind: u.kind, name: u.name, symbol: u.symbol, sidc: u.sidc, radioFrequency: u.radioFrequency, color: u.color })
          .returning({ id: units.id });
        ids.set(u.id, row!.id);
        count.units++;
      }
      pending = pending.filter((u) => !ready.includes(u));
    }

    for (const z of data.zones) {
      const parsed = zoneInputSchema.safeParse(remapIds({ name: z.name, shape: z.shape, type: z.type, geometry: z.geometry, style: z.style, visibility: z.visibility, triggers: z.triggers }, ids));
      if (!parsed.success) {
        skipped.push(`zone:${z.name}`);
        continue;
      }
      try {
        const zone = await this.app.zones.create(gameId, parsed.data as Parameters<typeof this.app.zones.create>[1]);
        ids.set(z.id, zone.id);
        count.zones++;
      } catch {
        skipped.push(`zone:${z.name}`);
      }
    }

    // Drapeaux : créés sans conditions (elles citent d'autres drapeaux), puis conditions posées.
    const usableTags = new Set<string>();
    if (accountId) {
      const own = await this.db.select({ id: flagTags.id }).from(flagTags).where(eq(flagTags.accountId, accountId));
      const used = new Set((await this.db.select({ tagId: flags.tagId }).from(flags).where(eq(flags.gameId, gameId))).map((f) => f.tagId));
      for (const t of own) if (!used.has(t.id)) usableTags.add(t.id);
    }
    const created: Array<{ id: string; prerequisites: Record<string, unknown> }> = [];
    for (const f of data.flags) {
      const tagId = f.tagId && usableTags.has(f.tagId) ? f.tagId : null;
      if (tagId) usableTags.delete(tagId);
      const parsed = flagInputSchema.safeParse({ name: f.name, position: [f.lon, f.lat], ownerTeamId: f.ownerTeamId ? (ids.get(f.ownerTeamId) ?? null) : null, orgaLocked: f.orgaLocked, tagId, value: f.value });
      if (!parsed.success) {
        skipped.push(`flag:${f.name}`);
        continue;
      }
      try {
        const flag = await this.app.flags.create(gameId, parsed.data as Parameters<typeof this.app.flags.create>[1]);
        ids.set(f.id, flag.id);
        created.push({ id: flag.id, prerequisites: f.prerequisites });
        count.flags++;
      } catch {
        skipped.push(`flag:${f.name}`);
      }
    }
    for (const c of created) {
      const prerequisites = remapIds(c.prerequisites, ids);
      const flagIds = Array.isArray(prerequisites.flagIds) ? prerequisites.flagIds : [];
      const byTeam = prerequisites.byTeam && typeof prerequisites.byTeam === 'object' ? Object.keys(prerequisites.byTeam) : [];
      if (!flagIds.length && !byTeam.length) continue;
      try {
        await this.app.flags.update(gameId, c.id, { prerequisites } as Parameters<typeof this.app.flags.update>[2]);
      } catch {
        skipped.push('flag:conditions');
      }
    }

    for (const g of data.perkGrants) {
      const teamId = ids.get(g.teamId);
      if (!teamId) continue;
      try {
        await this.app.perks.putGrant(gameId, teamId, g.perkId as PerkId, { uses: g.uses, allowedLevels: g.allowedLevels, cooldownSec: g.cooldownSec, params: remapIds(g.params, ids) });
      } catch {
        skipped.push(`perk:${g.perkId}`);
      }
    }

    for (const o of data.objects) {
      const teamId = o.teamId ? ids.get(o.teamId) : null;
      if (o.teamId && !teamId) continue;
      const parsed = createMapObjectSchema.safeParse({ id: crypto.randomUUID(), kind: o.kind, geometry: o.geometry, style: remapIds(o.style, ids), label: o.label, comment: o.comment, shareScope: o.shareScope, teamId: teamId ?? null, recipientMembershipId: null });
      if (!parsed.success) {
        skipped.push(`object:${o.label || o.kind}`);
        continue;
      }
      try {
        await this.app.objects.create(gameId, { kind: 'orga' }, accountId, parsed.data);
        count.objects++;
      } catch {
        skipped.push(`object:${o.label || o.kind}`);
      }
    }

    // Images superposées (D100) : réimportées avec leur image ; l'équipe qui les voit est réécrite.
    for (const o of data.overlays) {
      const teamId = o.teamId ? (ids.get(o.teamId) ?? null) : null;
      const parsed = createOverlaySchema.safeParse({
        id: crypto.randomUUID(),
        name: o.name,
        image: o.image,
        imageWidth: o.imageWidth,
        imageHeight: o.imageHeight,
        placement: o.placement,
        visibility: o.visibility === 'team' && !teamId ? 'orga' : o.visibility,
        teamId,
      });
      if (!parsed.success) {
        skipped.push(`overlay:${o.name}`);
        continue;
      }
      try {
        await this.app.overlays.create(gameId, parsed.data);
        count.overlays++;
      } catch {
        skipped.push(`overlay:${o.name}`);
      }
    }

    // Réglages : les identifiants réécrits ; l'escorté est un joueur, absent d'un terrain.
    const settings = remapIds(data.settings, ids) as Record<string, unknown>;
    const escort = settings.escortRules as { vipMembershipId?: string | null } | undefined;
    if (escort?.vipMembershipId) {
      settings.escortRules = { ...escort, vipMembershipId: null };
      skipped.push('escort:vip');
    }
    for (const key of ['escortRules', 'rushRules', 'brRules'] as const) {
      if (!settings[key]) continue;
      try {
        settings[key] =
          key === 'escortRules'
            ? await this.app.escort.checkRules(gameId, settings[key] as never)
            : key === 'rushRules'
              ? await this.app.rush.checkRules(gameId, settings[key] as never)
              : await this.app.br.checkRules(gameId, brRulesOf(settings[key]));
      } catch {
        delete settings[key];
        skipped.push(key);
      }
    }
    await this.db
      .update(games)
      .set({
        ...(data.bounds ? { bounds: data.bounds as never } : {}),
        defaultBasemap: data.defaultBasemap,
        settings: sql`${games.settings} || ${JSON.stringify(settings)}::jsonb` as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(games.id, gameId));
    // Les téléphones déjà connectés relisent tout (équipes, réglages, modes).
    this.app.io?.to(rooms.game(gameId)).emit('flags:changed');
    this.app.io?.to(rooms.game(gameId)).emit('escort:changed');
    await this.app.rush.changed(gameId);
    await this.app.br.changed(gameId);
    await this.app.command.changed(gameId);
    return { ...count, skipped };
  }

  /** Erreur lisible si le terrain fourni ne suit pas le format. */
  static check(raw: unknown): TerrainData {
    const parsed = terrainDataSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, 'VALIDATION', 'Fichier de terrain invalide.');
    return parsed.data;
  }
}
