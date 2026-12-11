import { canManageUnit, canPlaceMember, canRestructureUnit, LEVEL, wouldCreateCycle, type OrbatActor } from '@bse/shared';

/* Règles d'affichage et de glisser-déposer de l'ORBAT, pures et testées. Le serveur tranche. */

export interface OrbatUnitView {
  id: string;
  teamId: string;
  parentId: string | null;
  kind: string;
  name: string;
  radioFrequency: string | null;
  leaderMembershipId: string | null;
  symbol: string;
  color: string | null;
}
export interface OrbatMemberView {
  membershipId: string;
  name: string;
  level: number;
  teamId: string | null;
  unitId: string | null;
  individualRole: string;
}

export interface TreeNode {
  unit: OrbatUnitView;
  members: OrbatMemberView[];
  children: TreeNode[];
}

const byLevelThenName = (a: OrbatMemberView, b: OrbatMemberView) => a.level - b.level || a.name.localeCompare(b.name);

/** Arbre d'une équipe : unités racines, sous-unités, membres (chef en premier). */
export function buildTree(units: readonly OrbatUnitView[], members: readonly OrbatMemberView[], teamId: string): { roots: TreeNode[]; loose: OrbatMemberView[] } {
  const mine = units.filter((u) => u.teamId === teamId);
  const ids = new Set(mine.map((u) => u.id));
  const node = (u: OrbatUnitView, seen: Set<string>): TreeNode => {
    seen.add(u.id);
    const list = members.filter((m) => m.unitId === u.id).sort(byLevelThenName);
    const leader = list.findIndex((m) => m.membershipId === u.leaderMembershipId);
    if (leader > 0) list.unshift(...list.splice(leader, 1));
    return {
      unit: u,
      members: list,
      children: mine.filter((c) => c.parentId === u.id && !seen.has(c.id)).map((c) => node(c, seen)),
    };
  };
  const seen = new Set<string>();
  // Une unité dont le parent n'existe plus remonte au sommet.
  const roots = mine.filter((u) => !u.parentId || !ids.has(u.parentId)).map((u) => node(u, seen));
  const loose = members.filter((m) => m.teamId === teamId && (!m.unitId || !ids.has(m.unitId))).sort(byLevelThenName);
  return { roots, loose };
}

export type Dragged = { type: 'member'; id: string } | { type: 'unit'; id: string };

/** Peut-on lâcher cet élément sur cette cible (unité, ou `null` = sommet de l'équipe) ? */
export function canDrop(actor: OrbatActor, units: readonly OrbatUnitView[], members: readonly OrbatMemberView[], dragged: Dragged, target: string | null): boolean {
  if (dragged.type === 'member') {
    const m = members.find((x) => x.membershipId === dragged.id);
    if (!m || m.unitId === target) return false;
    return canPlaceMember(actor, units, m, target);
  }
  const u = units.find((x) => x.id === dragged.id);
  if (!u || u.parentId === target || u.id === target) return false;
  if (!canRestructureUnit(actor, units, u.id)) return false;
  if (target === null) return actor.kind === 'orga' || (actor.level ?? LEVEL.player) <= LEVEL.commander;
  const parent = units.find((x) => x.id === target);
  if (!parent || parent.teamId !== u.teamId) return false;
  return canManageUnit(actor, units, target) && !wouldCreateCycle(units, u.id, target);
}

/** Peut-on déplacer cet élément quelque part ? (sert à n'afficher la poignée que si c'est utile) */
export function isDraggable(actor: OrbatActor, units: readonly OrbatUnitView[], members: readonly OrbatMemberView[], dragged: Dragged, teamId: string): boolean {
  const targets: Array<string | null> = [null, ...units.filter((u) => u.teamId === teamId).map((u) => u.id)];
  return targets.some((t) => canDrop(actor, units, members, dragged, t));
}
