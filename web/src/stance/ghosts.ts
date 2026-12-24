import { distanceMeters, ghostShown, type Stance, type StanceSlot } from '@bse/shared';
import type { LonLat } from '../objects/geometry';

export interface PlacedSlot extends StanceSlot {
  /** Distance qui reste à faire ; null si la position de l'homme est inconnue. */
  away: number | null;
  shown: boolean;
}

const stanceKey = (s: Stance) => `${s.leaderId}|${s.kind}|${s.shape}|${s.spacing}`;

/**
 * Fantômes à montrer : celui d'un homme s'efface quand il est à sa place et revient s'il s'écarte.
 * `memory` garde l'état précédent (hystérésis) ; un nouveau dispositif repart de zéro.
 */
export function placeSlots(stance: Stance, positionOf: (id: string) => LonLat | null, memory: Map<string, boolean>): PlacedSlot[] {
  return stance.slots.map((s) => {
    const key = `${stanceKey(stance)}|${s.membershipId}`;
    const at = positionOf(s.membershipId);
    const away = at ? distanceMeters({ lon: at[0], lat: at[1] }, { lon: s.position[0], lat: s.position[1] }) : null;
    const shown = away === null || ghostShown(memory.get(key) ?? true, away, stance.spacing);
    memory.set(key, shown);
    return { ...s, away, shown };
  });
}
