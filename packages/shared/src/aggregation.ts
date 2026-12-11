import type { LiveMember, LiveUnit } from './live.js';

/**
 * Repli des membres en symboles d'unité au dézoom (§4.4). Fonction pure.
 * Le symbole d'une unité se place sur son chef : le chef déclaré, sinon le
 * membre le plus gradé de l'unité, sinon le chef de l'unité parente
 * (le capitaine quand le groupe n'a pas de chef positionné).
 */
export interface UnitGroup {
  unit: LiveUnit;
  anchor: LiveMember;
  members: LiveMember[];
}

export interface Aggregated {
  groups: UnitGroup[];
  /** Membres sans unité : ils restent affichés individuellement. */
  loose: LiveMember[];
}

const positioned = (m: LiveMember) => m.position !== null;

function leaderOf(unit: LiveUnit, byUnit: Map<string, LiveMember[]>, units: Map<string, LiveUnit>, seen = new Set<string>()): LiveMember | null {
  if (seen.has(unit.id)) return null;
  seen.add(unit.id);
  const members = (byUnit.get(unit.id) ?? []).filter(positioned);
  const declared = members.find((m) => m.membershipId === unit.leaderMembershipId);
  if (declared) return declared;
  const ranked = [...members].sort((a, b) => a.level - b.level || a.membershipId.localeCompare(b.membershipId))[0];
  if (ranked) return ranked;
  const parent = unit.parentId ? units.get(unit.parentId) : undefined;
  return parent ? leaderOf(parent, byUnit, units, seen) : null;
}

export function aggregateByUnit(members: readonly LiveMember[], units: readonly LiveUnit[]): Aggregated {
  const unitById = new Map(units.map((u) => [u.id, u]));
  const byUnit = new Map<string, LiveMember[]>();
  const loose: LiveMember[] = [];
  for (const m of members) {
    if (m.unitId && unitById.has(m.unitId)) byUnit.set(m.unitId, [...(byUnit.get(m.unitId) ?? []), m]);
    else if (positioned(m)) loose.push(m);
  }
  const groups: UnitGroup[] = [];
  for (const [unitId, list] of byUnit) {
    const unit = unitById.get(unitId)!;
    const anchor = leaderOf(unit, byUnit, unitById);
    if (anchor) groups.push({ unit, anchor, members: list });
  }
  return { groups, loose };
}
