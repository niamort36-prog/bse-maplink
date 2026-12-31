import { isInSubtree, type MapObject } from '@bse/shared';
import type { CampState } from './protocol';

/*
 * Qui voit un repère du commandant. MapLink partage avec toute l'équipe, sa propre unité ou UN joueur : pour montrer un
 * repère à une autre squad, le code en pose un exemplaire privé par joueur. Partout ailleurs, ils ne comptent que pour un.
 */

/** shortcut: une unité plus nombreuse voit un repère d'équipe, à revoir si MapLink permet un jour de viser une unité. */
const MAX_COPIES = 12;

/** Ceux qui reçoivent les ordres de cette unité et de ses équipes. null : trop nombreux, ou personne ; toute l'équipe verra. */
export function readersOf(s: CampState, unitId: string): string[] | null {
  const units = s.live?.units ?? [];
  const ids = (s.live?.members ?? []).filter((m) => m.membershipId !== s.profile.membershipId && m.teamId === s.profile.team?.id && m.unitId !== null && isInSubtree(units, unitId, m.unitId)).map((m) => m.membershipId);
  return ids.length && ids.length <= MAX_COPIES ? ids : null;
}

const keyOf = (o: MapObject) => JSON.stringify([o.kind, o.label, o.style.iconKey, o.geometry]);
const isCopy = (s: CampState, o: MapObject) => o.shareScope === 'player' && o.ownerMembershipId === s.profile.membershipId;

/** Les autres exemplaires du même repère. */
export const copiesOf = (s: CampState, o: MapObject): MapObject[] => (isCopy(s, o) ? s.objects.filter((x) => x.id !== o.id && isCopy(s, x) && keyOf(x) === keyOf(o)) : []);

/** Les objets de la carte, un seul exemplaire de chaque repère. */
export function distinct(s: CampState): MapObject[] {
  const seen = new Set<string>();
  return s.objects.filter((o) => {
    if (!isCopy(s, o)) return true;
    const key = keyOf(o);
    return !seen.has(key) && !!seen.add(key);
  });
}

/** Ce repère est-il montré à l'un de ces joueurs ? `ids` null : à toute l'équipe. */
export const shownTo = (s: CampState, o: MapObject, ids: readonly string[] | null): boolean =>
  !isCopy(s, o) || ids === null || [o, ...copiesOf(s, o)].some((x) => ids.includes(x.recipientMembershipId!));

/** « , vu seulement par Alpha », ou rien. */
export function audienceText(s: CampState, o: MapObject): string {
  if (!isCopy(s, o)) return '';
  const names = [o, ...copiesOf(s, o)].map((x) => {
    const m = s.live?.members.find((y) => y.membershipId === x.recipientMembershipId);
    return s.live?.units.find((u) => u.id === m?.unitId)?.name ?? m?.callsign ?? m?.nickname;
  });
  return `, vu seulement par ${[...new Set(names.filter(Boolean))].join(', ') || 'un joueur parti'}`;
}
