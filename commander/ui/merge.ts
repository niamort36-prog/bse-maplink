import { mapObjectStyleSchema, type Flag, type LiveSnapshot, type MapObject, type Zone } from '@bse/shared';
import type { CampView, Plan } from '../src/protocol';

const unique = <T,>(lists: readonly (readonly T[])[], key: (x: T) => string): T[] => [...new Map(lists.flat().map((x) => [key(x), x])).values()];

export interface MapContent {
  snapshot: LiveSnapshot | null;
  objects: MapObject[];
  zones: Zone[];
  flags: Flag[];
}

/** Une proposition telle qu'elle apparaîtrait sur la carte : l'élément lui-même, ou une flèche vers la destination d'un ordre. */
function preview(p: Plan, objects: readonly MapObject[], gameId: string): MapObject | null {
  const base: MapObject = {
    id: p.id, gameId, kind: 'marker', geometry: { type: 'Point', coordinates: [0, 0] }, style: mapObjectStyleSchema.parse({ iconKey: 'waypoint-point', dashed: true, showTime: false }),
    label: 'À valider', comment: '', shareScope: 'self', teamId: null, unitId: null, recipientMembershipId: null, ownerMembershipId: null, ownerName: '', createdAt: '', updatedAt: '',
  };
  const target = p.points[0];
  if (p.path === 'orders') {
    if (!target) return null;
    return p.from ? { ...base, kind: 'arrow', geometry: { type: 'LineString', coordinates: [p.from, target] } } : { ...base, geometry: { type: 'Point', coordinates: target } };
  }
  const changed = p.body as Partial<MapObject> | null;
  const source = changed?.kind ? base : objects.find((o) => o.id === p.objectId);
  if (!source || !changed) return null;
  const merged = { ...source, ...changed, id: p.id };
  return { ...merged, label: `À valider : ${merged.label}`, style: { ...merged.style, dashed: true, showTime: false } };
}

/** Ce que voient les camps affichés, réuni pour la carte seulement (une zone vue des deux n'est dessinée qu'une fois). Pur. */
export function mergeCamps(camps: readonly CampView[]): MapContent {
  const states = camps.flatMap((c) => (c.state ? [c.state] : []));
  const lives = states.flatMap((s) => (s.live ? [s.live] : []));
  return {
    snapshot: lives[0]
      ? { ...lives[0], view: 'omniscient', teams: unique(lives.map((l) => l.teams), (t) => t.id), units: unique(lives.map((l) => l.units), (u) => u.id), members: unique(lives.map((l) => l.members), (m) => m.membershipId) }
      : null,
    objects: [
      ...unique(states.map((s) => s.objects), (o) => o.id),
      ...camps.flatMap((c) => (c.state ? c.proposals.flatMap((p) => preview(p.plan, c.state!.objects, c.state!.profile.game.id) ?? []) : [])),
    ],
    zones: unique(states.map((s) => s.zones), (z) => z.id),
    flags: unique(states.map((s) => s.flags), (f) => f.id),
  };
}
