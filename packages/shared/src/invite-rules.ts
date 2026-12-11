import { LEVEL } from './roles.js';
import { isInSubtree, type UnitNode } from './orbat.js';

/**
 * Qui peut émettre quelle invitation (§2, §3.6). Fonction pure : le serveur
 * lui passe les faits lus en base et applique le verdict.
 */
export interface Inviter {
  kind: 'orga' | 'member';
  /** Pour un membre : son niveau (2 à 5), son équipe, son unité. */
  level?: number;
  teamId?: string | null;
  unitId?: string | null;
}

export interface InviteTarget {
  level: number;
  teamId: string | null;
  unitId: string | null;
}

export type InviteVerdict =
  | { ok: true }
  | { ok: false; reason: 'LEVEL_TOO_HIGH' | 'OTHER_TEAM' | 'OUT_OF_BRANCH' | 'TEAM_REQUIRED' | 'ORGA_ONLY' };

export function checkInvite(inviter: Inviter, target: InviteTarget, units: readonly UnitNode[]): InviteVerdict {
  // Invitation « orga » : réservée aux orgas, sans équipe.
  if (target.level === LEVEL.orga) {
    return inviter.kind === 'orga' ? { ok: true } : { ok: false, reason: 'ORGA_ONLY' };
  }
  if (target.teamId === null) return { ok: false, reason: 'TEAM_REQUIRED' };
  if (inviter.kind === 'orga') return { ok: true };

  const level = inviter.level ?? LEVEL.player;
  if (target.level <= level) return { ok: false, reason: 'LEVEL_TOO_HIGH' };
  if (target.teamId !== inviter.teamId) return { ok: false, reason: 'OTHER_TEAM' };

  // Le commandant couvre toute sa faction. En dessous, on reste dans sa branche.
  if (level > LEVEL.commander) {
    if (!inviter.unitId) return { ok: false, reason: 'OUT_OF_BRANCH' };
    if (!target.unitId || !isInSubtree(units, inviter.unitId, target.unitId)) {
      return { ok: false, reason: 'OUT_OF_BRANCH' };
    }
  }
  return { ok: true };
}
