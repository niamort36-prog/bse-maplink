import type { ChatActor } from '@bse/shared';
import type { Db } from '../db/client.js';
import type { Principal } from '../auth/sessions.js';
import { notFound } from '../errors.js';
import { isGameOrga } from './games.js';

/**
 * L'appelant vu par les règles de jeu : orga de la partie, ou membre de cette
 * partie. Tout autre cas est une partie « introuvable » (on ne révèle rien).
 */
export async function actorFor(
  db: Db,
  p: Principal,
  gameId: string,
  opts: { read?: boolean } = {},
): Promise<{ actor: ChatActor; accountId: string | null }> {
  if (await isGameOrga(db, p, gameId)) return { actor: { kind: 'orga' }, accountId: p.kind === 'account' ? p.accountId : null };
  if (p.kind === 'player' && p.gameId === gameId) {
    // Marshall (D93) : lit comme l'orga (vue omnisciente), n'écrit jamais en son nom.
    if (p.marshal && opts.read) return { actor: { kind: 'orga' }, accountId: null };
    return {
      actor: { kind: 'member', membershipId: p.membershipId, teamId: p.teamId, unitId: p.unitId, level: p.level, ...(p.marshal ? { marshal: true } : {}) },
      accountId: null,
    };
  }
  throw notFound('Partie introuvable.');
}
