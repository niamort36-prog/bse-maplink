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
