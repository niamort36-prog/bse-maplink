import type { MapGeometry, MARKER_AFFILIATIONS, UpdateMapObject } from '@bse/shared';
import { isColorable } from '../icons';
import { anchorOf, translate } from './geometry';
import type { FormValue } from './ObjectForm';
import type { ShownObject } from './outbox';
import { iconEntry } from './render';

/** Plusieurs objets à la fois (D168) : calculs purs. */

type LonLat = [number, number];

export function objectAnchor(o: Pick<ShownObject, 'geometry'>): LonLat {
  const g = o.geometry;
  return g.type === 'Point' ? g.coordinates : g.type === 'LineString' ? anchorOf(g.coordinates) : anchorOf(g.coordinates[0]!);
}

/** Géométries une fois `lead` posé en `to` : les autres gardent leur écart avec lui. */
export function movedWith(lead: ShownObject, list: readonly ShownObject[], to: LonLat): Array<{ id: string; geometry: MapGeometry }> {
  const from = objectAnchor(lead);
  const shift = (coords: readonly LonLat[]) => translate(coords, to[0] - from[0], to[1] - from[1]);
  return list.map(({ id, geometry: g }) => ({
    id,
    geometry:
      g.type === 'Point'
        ? { type: 'Point', coordinates: shift([g.coordinates])[0]! }
        : g.type === 'LineString'
          ? { type: 'LineString', coordinates: shift(g.coordinates) }
          : { type: 'Polygon', coordinates: [shift(g.coordinates[0]!)] },
  }));
}

export type ShareValue = Pick<FormValue, 'shareScope' | 'recipientMembershipId' | 'teamId'>;

/** Ce que l'on change pour tous ; un champ absent reste comme il est sur chaque objet. */
export interface ManyChange {
  color?: string;
  affiliation?: (typeof MARKER_AFFILIATIONS)[number];
  share?: ShareValue;
}

/** Modification à envoyer pour cet objet, ou `null` si rien ne s'applique à lui. */
export function changeFor(o: ShownObject, c: ManyChange, orga: boolean): UpdateMapObject | null {
  const entry = o.kind === 'marker' ? iconEntry(o.style.iconKey) : undefined;
  const style: NonNullable<UpdateMapObject['style']> = {};
  if (c.color && (o.kind !== 'marker' || isColorable(entry))) style.color = c.color;
  // Seulement si l'icône existe dans cette faction : on n'en invente pas.
  if (c.affiliation && entry && (entry.files as Record<string, string | undefined>)[c.affiliation]) style.affiliation = c.affiliation;
  const body: UpdateMapObject = Object.keys(style).length ? { style } : {};
  // L'orga ne repartage que ses propres objets ; ceux des joueurs gardent leur portée.
  if (c.share && orga && o.ownerMembershipId === null) Object.assign(body, { shareScope: c.share.shareScope, teamId: c.share.shareScope === 'team' ? (c.share.teamId ?? null) : null });
  // Sans escouade chez l'auteur, le serveur refuserait tout, couleur comprise.
  if (c.share && !orga && !(c.share.shareScope === 'unit' && !o.unitId)) Object.assign(body, { shareScope: c.share.shareScope, recipientMembershipId: c.share.recipientMembershipId });
  return Object.keys(body).length ? body : null;
}
