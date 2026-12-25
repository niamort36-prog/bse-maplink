import type { Flag, LiveSnapshot, MapObject, Zone } from '@bse/shared';
import type { CampView } from '../src/protocol';

const unique = <T,>(lists: readonly (readonly T[])[], key: (x: T) => string): T[] => [...new Map(lists.flat().map((x) => [key(x), x])).values()];

export interface MapContent {
  snapshot: LiveSnapshot | null;
  objects: MapObject[];
  zones: Zone[];
  flags: Flag[];
}

/** Ce que voient les camps affichés, réuni pour la carte seulement (une zone vue des deux n'est dessinée qu'une fois). Pur. */
export function mergeCamps(camps: readonly CampView[]): MapContent {
  const states = camps.flatMap((c) => (c.state ? [c.state] : []));
  const lives = states.flatMap((s) => (s.live ? [s.live] : []));
  return {
    snapshot: lives[0]
      ? { ...lives[0], view: 'omniscient', teams: unique(lives.map((l) => l.teams), (t) => t.id), units: unique(lives.map((l) => l.units), (u) => u.id), members: unique(lives.map((l) => l.members), (m) => m.membershipId) }
      : null,
    objects: unique(states.map((s) => s.objects), (o) => o.id),
    zones: unique(states.map((s) => s.zones), (z) => z.id),
    flags: unique(states.map((s) => s.flags), (f) => f.id),
  };
}
