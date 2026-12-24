import { z } from 'zod';
import { INDIVIDUAL_ROLES, LEVEL } from './roles.js';
import { ROLE_ENTITY } from './symbology.js';

/**
 * Arbre ORBAT (§4.9) : fonctions pures sur les unités d'une équipe.
 */
export interface UnitNode {
  id: string;
  parentId: string | null;
}

/** Vrai si `targetId` est `rootId` ou l'un de ses descendants. Résiste aux boucles. */
export function isInSubtree(units: readonly UnitNode[], rootId: string, targetId: string): boolean {
  const parentOf = new Map(units.map((u) => [u.id, u.parentId]));
  const seen = new Set<string>();
  let current: string | null | undefined = targetId;
  while (current && !seen.has(current)) {
    if (current === rootId) return true;
    seen.add(current);
    current = parentOf.get(current);
  }
  return false;
}

/** Vrai si rattacher `unitId` sous `newParentId` créerait une boucle. */
export function wouldCreateCycle(units: readonly UnitNode[], unitId: string, newParentId: string | null): boolean {
  if (newParentId === null) return false;
  return isInSubtree(units, unitId, newParentId);
}

/* ---------- Édition de l'ORBAT (§4.9, phase 6) ---------- */


export const UNIT_KINDS = ['section', 'squad', 'team'] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];

/**
 * Symboles d'unité proposés : uniquement des codes d'entité APP-6D déjà
 * vérifiés (voir symbology.ts). Rien n'est inventé.
 */
export const UNIT_SYMBOLS = ['command', 'infantry', 'recon', 'sniper', 'medic', 'radio', 'engineer', 'drone'] as const;
export type UnitSymbol = (typeof UNIT_SYMBOLS)[number];
export const UNIT_SYMBOL_ENTITY: Record<UnitSymbol, string> = {
  // Entité non spécifiée (000000) : le cadre vide, pour un commandement.
  command: '000000',
  infantry: ROLE_ENTITY.rifleman!,
  recon: ROLE_ENTITY.recon!,
  sniper: ROLE_ENTITY.sniper!,
  medic: ROLE_ENTITY.medic!,
  radio: ROLE_ENTITY.radio!,
  engineer: ROLE_ENTITY.engineer!,
  drone: ROLE_ENTITY.drone!,
};

/** Grade que donne la tête d'une unité : chef de section = capitaine, chef de groupe ou d'équipe = chef de groupe. */
export const leaderLevelFor = (kind: string): number => (kind === 'section' ? LEVEL.captain : LEVEL.squadLeader);

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Couleur au format #RRGGBB.');

export const unitPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    kind: z.enum(UNIT_KINDS),
    parentId: z.uuid().nullable(),
    radioFrequency: z.string().trim().max(20).nullable(),
    symbol: z.enum(UNIT_SYMBOLS),
    color: hexColor.nullable(),
    leaderMembershipId: z.uuid().nullable(),
  })
  .partial();
export type UnitPatch = z.infer<typeof unitPatchSchema>;

export const memberPlacementSchema = z.object({ unitId: z.uuid().nullable() });
/** Fonction d'un joueur changée par son chef (D121). */
export const memberPatchSchema = z.object({ individualRole: z.enum(INDIVIDUAL_ROLES) });

export interface OrbatActor {
  kind: 'orga' | 'member';
  teamId?: string | null;
  unitId?: string | null;
  level?: number;
}
export interface OrbatUnit extends UnitNode {
  teamId: string;
}

/**
 * Qui gère une unité : l'orga ; le commandant toute son équipe ; un
 * capitaine ou un chef de groupe son unité et ce qu'il y a dessous.
 */
export function canManageUnit(actor: OrbatActor, units: readonly OrbatUnit[], unitId: string): boolean {
  if (actor.kind === 'orga') return true;
  const unit = units.find((u) => u.id === unitId);
  if (!unit || unit.teamId !== actor.teamId) return false;
  const level = actor.level ?? LEVEL.player;
  if (level <= LEVEL.commander) return true;
  if (level >= LEVEL.player || !actor.unitId) return false;
  return isInSubtree(units, actor.unitId, unitId);
}

/** Créer une unité sous `parentId` (null = au sommet de l'équipe : commandant et orga). */
export function canCreateUnit(actor: OrbatActor, units: readonly OrbatUnit[], teamId: string, parentId: string | null): boolean {
  if (actor.kind === 'orga') return true;
  if (actor.teamId !== teamId) return false;
  if (parentId === null) return (actor.level ?? LEVEL.player) <= LEVEL.commander;
  return canManageUnit(actor, units, parentId);
}

/**
 * Restructurer (déplacer, supprimer) : il faut gérer l'unité ET ne pas
 * toucher à sa propre unité (on ne se retire pas le sol sous les pieds).
 */
export function canRestructureUnit(actor: OrbatActor, units: readonly OrbatUnit[], unitId: string): boolean {
  if (actor.kind === 'member' && actor.unitId === unitId && (actor.level ?? LEVEL.player) > LEVEL.commander) return false;
  return canManageUnit(actor, units, unitId);
}

/**
 * Placer un joueur dans une unité (null = sans unité) : il faut gérer
 * l'unité d'arrivée et celle de départ, et le joueur doit être moins gradé
 * (un capitaine ne déplace pas son commandant). Un joueur sans unité ne
 * peut être pris que par un capitaine ou plus.
 */
export function canPlaceMember(
  actor: OrbatActor,
  units: readonly OrbatUnit[],
  member: { teamId: string | null; unitId: string | null; level: number },
  toUnitId: string | null,
): boolean {
  if (actor.kind === 'orga') return true;
  const level = actor.level ?? LEVEL.player;
  if (member.teamId !== actor.teamId || member.level <= level) return false;
  const from = member.unitId === null ? level <= LEVEL.captain && (level <= LEVEL.commander || toUnitId !== null) : canManageUnit(actor, units, member.unitId);
  const to = toUnitId === null ? level <= LEVEL.commander : canManageUnit(actor, units, toUnitId);
  return from && to;
}
