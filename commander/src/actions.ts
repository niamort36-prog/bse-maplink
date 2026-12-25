import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hasBannedWord, isInSubtree, mapObjectStyleSchema, MARKER_AFFILIATIONS, type LiveMember, type MapGeometry, type MapObject } from '@bse/shared';
import { destination, distance, translate, type LonLat } from '@web/objects/geometry';
import { insideLimits, insideRing, zoneRing } from './limits';
import type { CampState, Limits, Plan } from './protocol';
import { middle, nameOf, type Refs } from './summary';

/*
 * Ce que l'IA peut faire, et rien d'autre. Elle ne donne que des références ; le code calcule les coordonnées et
 * vérifie tout. Une action refusée l'est avec sa raison, jamais corrigée en silence.
 */

/** Icônes proposées à l'IA : clés du catalogue de MapLink. */
export const ICONS = {
  infantry: 'infanterie', sniper: 'tireur d\'élite', reco: 'reconnaissance', 'mechanized-armor': 'blindé', transportation: 'transport', mortar: 'mortier', command: 'commandement', uav: 'drone',
  'structure-bunker': 'bunker', 'structure-foxhole': 'trou de combat', 'structure-outpost': 'poste avancé', 'structure-roadblock': 'barrage routier', 'contact-point': 'point de contact',
  'rally-point': 'point de ralliement', 'firing-point': 'position de tir', 'hide-point': 'cachette', 'checkpoint-point': 'point de contrôle', 'waypoint-point': 'point de passage',
  'interest-point': 'point d\'intérêt', 'target-point': 'cible', 'casualty-collect-point': 'regroupement des touchés', 'ammunition-supply-point': 'ravitaillement en munitions',
} as const;
const ICON_KEYS = Object.keys(ICONS) as [keyof typeof ICONS, ...(keyof typeof ICONS)[]];

export const MAX_OWN_OBJECTS = 15;
const MAX_TEXT = 500;
const MAX_LABEL = 60;
const MAX_OFFSET_M = 2000;

const place = z.object({ ref: z.string(), bearingDeg: z.number().nullable(), distanceM: z.number().nullable() });
type Place = z.infer<typeof place>;
const affiliation = z.enum(MARKER_AFFILIATIONS);
/** Nom d'un joueur de l'équipe ; null = toute l'équipe. */
const to = z.string().nullable();

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('say'), channel: z.enum(['team', 'command', 'dm']), to, text: z.string() }),
  z.object({ type: z.literal('order'), unit: z.string(), text: z.string(), place: place.nullable() }),
  z.object({ type: z.literal('addMarker'), icon: z.enum(ICON_KEYS), affiliation, label: z.string(), comment: z.string(), place, to }),
  z.object({ type: z.literal('addDrawing'), shape: z.enum(['arrow', 'line', 'circle']), places: z.array(place).min(1).max(6), radiusM: z.number().nullable(), label: z.string(), affiliation, to }),
  z.object({ type: z.literal('moveMarker'), ref: z.string(), place }),
  z.object({ type: z.literal('removeMarker'), ref: z.string() }),
  z.object({ type: z.literal('remember'), text: z.string() }),
  z.object({ type: z.literal('none'), reason: z.string() }),
]);
export type Action = z.infer<typeof actionSchema>;
/** `reason` d'abord : le modèle pèse la situation avant d'agir, et l'orga lit pourquoi. */
export const replySchema = z.object({ reason: z.string(), actions: z.array(actionSchema).min(1).max(3) });

export interface Context {
  state: CampState;
  limits: Limits;
  refs: Refs;
  /** Lieux du dernier résumé. */
  places: ReadonlyMap<string, LonLat>;
}

class Refusal extends Error {}
const refuse = (why: string): never => {
  throw new Refusal(why);
};

/** Pourquoi un point ne peut pas être donné, ou null. */
export function placeProblem({ state, limits }: Pick<Context, 'state' | 'limits'>, p: LonLat): string | null {
  if (!limits.source) return 'limites du terrain inconnues';
  if (!insideLimits(limits, p)) return 'lieu hors des limites du terrain';
  const zone = state.zones.find((z) => z.type === 'forbidden' && insideRing(p, zoneRing(z) ?? []));
  return zone ? `lieu dans la zone interdite « ${zone.name} »` : null;
}

/** Un trait qui traverse une zone interdite y enverrait des joueurs, même si ses deux bouts sont dehors. */
function pathProblem(ctx: Pick<Context, 'state' | 'limits'>, points: readonly LonLat[]): string | null {
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const steps = Math.min(500, Math.ceil(distance(a, b) / 10));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const problem = placeProblem(ctx, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      if (problem) return `tracé refusé : ${problem}`;
    }
  }
  return null;
}

/** Référence écrite par le modèle : « U1 », mais aussi « U1 Alpha » ou le nom exact d'une seule unité. */
function refIn({ state, refs }: Context, text: string): string {
  const t = text.trim();
  const ref = /^[UMZF]\d+\b/.exec(t)?.[0];
  if (ref) return ref;
  const named = (state.live?.units ?? []).filter((u) => u.name.toLowerCase() === t.toLowerCase());
  return named.length === 1 ? refs.of('U', named[0]!.id) : t;
}

export function resolvePlace(ctx: Context, p: Place): LonLat {
  const origin = ctx.places.get(refIn(ctx, p.ref)) ?? refuse(`lieu inconnu : ${p.ref}`);
  const offset = p.distanceM ?? 0;
  if (offset < 0 || offset > MAX_OFFSET_M) refuse(`décalage de ${offset} m impossible`);
  if (offset > 0 && p.bearingDeg === null) refuse('décalage sans azimut');
  const point = offset ? destination(origin, (((p.bearingDeg ?? 0) % 360) + 360) % 360, offset) : origin;
  const problem = placeProblem(ctx, point);
  return problem ? refuse(problem) : point;
}

/** Points d'un plan à recontrôler à l'envoi : l'orga a pu tracer une zone interdite entre-temps. */
export function planProblem(ctx: Pick<Context, 'state' | 'limits'>, plan: Plan): string | null {
  const problem = plan.points.map((p) => placeProblem(ctx, p)).find((x) => x) ?? (plan.isPath ? pathProblem(ctx, plan.points) : null);
  if (problem) return problem;
  if (plan.objectId && !ctx.state.objects.some((o) => o.id === plan.objectId)) return 'cet élément n\'existe plus';
  return null;
}

const textOf = (s: string, max: number, what: string): string => {
  const t = s.trim();
  if (!t) refuse(`${what} vide`);
  if (hasBannedWord(t)) refuse(`${what} insultant`);
  // Les joueurs ne connaissent pas les références du résumé.
  const ref = /\b[UMZF]\d{1,3}\b/.exec(t);
  if (ref && what !== 'note') refuse(`${what} avec une référence interne (${ref[0]}), à remplacer par un nom ou une direction`);
  return t.length > max ? refuse(`${what} trop long (${t.length} caractères sur ${max})`) : t;
};
const optional = (s: string, max: number, what: string) => (s.trim() ? textOf(s, max, what) : '');

/** Transforme une action de l'IA en envoi prêt pour MapLink, ou dit pourquoi elle est refusée. */
export function planAction(a: Action, ctx: Context): { plan: Plan } | { refused: string } {
  try {
    return { plan: plan(a, ctx) };
  } catch (err) {
    if (err instanceof Refusal) return { refused: err.message };
    throw err;
  }
}

function plan(a: Action, ctx: Context): Plan {
  const { state, refs } = ctx;
  const me = state.profile.membershipId;
  const id = randomUUID();
  const base = { id, method: 'POST' as const, points: [] as LonLat[], isPath: false, from: null, objectId: null, needsClick: true };

  const player = (name: string): LiveMember => {
    const wanted = name.trim().toLowerCase();
    const found = (state.live?.members ?? []).filter((m) => m.membershipId !== me && m.teamId === state.profile.team?.id && [m.callsign, m.nickname].some((n) => n?.toLowerCase() === wanted));
    return found.length === 1 ? found[0]! : refuse(found.length ? `plusieurs joueurs s'appellent « ${name} »` : `joueur inconnu : « ${name} »`);
  };
  const share = (name: string | null) => (name === null ? { shareScope: 'team' as const, recipientMembershipId: null } : { shareScope: 'player' as const, recipientMembershipId: player(name).membershipId });
  const mine = (ref: string): MapObject => {
    const oid = refs.idOf(refIn(ctx, ref));
    const o = state.objects.find((x) => x.id === oid) ?? refuse(`élément inconnu : ${ref}`);
    return o.ownerMembershipId === me ? o : refuse(`${ref} n'est pas à vous`);
  };
  const canDraw = () => {
    if (state.live?.disabledFeatures?.includes('markers')) refuse('l\'orga a retiré les marqueurs dans cette partie');
  };
  const room = () => {
    canDraw();
    if (state.objects.filter((o) => o.ownerMembershipId === me).length >= MAX_OWN_OBJECTS) refuse(`déjà ${MAX_OWN_OBJECTS} éléments à vous sur la carte`);
  };

  switch (a.type) {
    case 'say': {
      const recipient = a.channel === 'dm' ? player(a.to ?? refuse('message privé sans destinataire')) : null;
      const body = textOf(a.text, MAX_TEXT, 'texte');
      const where = { team: 'équipe', command: 'commandement', dm: `privé à ${recipient ? nameOf(recipient) : ''}` }[a.channel];
      return { ...base, path: 'messages', body: { id, channel: a.channel, body, recipientMembershipId: recipient?.membershipId ?? null }, text: `[${where}] ${body}`, needsClick: false };
    }
    case 'order': {
      const all = a.unit === 'all';
      const units = state.live?.units ?? [];
      const unit = all ? null : (units.find((u) => u.id === refs.idOf(refIn(ctx, a.unit))) ?? refuse(`unité inconnue : ${a.unit}`));
      const targets = (state.live?.members ?? []).filter((m) => m.membershipId !== me && m.teamId === state.profile.team?.id && (!unit || (m.unitId !== null && isInSubtree(units, unit.id, m.unitId))));
      if (!targets.length) refuse('personne dans cette unité');
      const body = textOf(a.text, MAX_TEXT, 'ordre');
      const p = a.place && resolvePlace(ctx, a.place);
      return {
        ...base,
        path: 'orders',
        body: { id, unitId: unit?.id ?? null, body, position: p && { lon: p[0], lat: p[1] } },
        text: `Ordre à ${unit ? unit.name : 'toute l\'équipe'} : ${body}`,
        points: p ? [p] : [],
        from: unit ? (ctx.places.get(refs.of('U', unit.id)) ?? null) : null,
      };
    }
    case 'addMarker': {
      room();
      const p = resolvePlace(ctx, a.place);
      const style = mapObjectStyleSchema.parse({ iconKey: a.icon, affiliation: a.affiliation });
      const label = textOf(a.label, MAX_LABEL, 'nom');
      return { ...base, path: 'objects', body: { id, kind: 'marker', geometry: { type: 'Point', coordinates: p }, style, label, comment: optional(a.comment, MAX_TEXT, 'commentaire'), ...share(a.to) }, text: `Marqueur « ${label} » (${ICONS[a.icon]})`, points: [p] };
    }
    case 'addDrawing': {
      room();
      const points = a.places.map((x) => resolvePlace(ctx, x));
      const label = optional(a.label, MAX_LABEL, 'nom');
      const color = { friend: '#3B82F6', hostile: '#EF4444', neutral: '#22C55E', unknown: '#FFD24D' }[a.affiliation];
      const circle = a.shape === 'circle';
      if (circle && points.length !== 1) refuse('un cercle n\'a qu\'un lieu');
      if (!circle && points.length < 2) refuse('un trait demande au moins deux lieux');
      const radius = circle ? (a.radiusM ?? 0) : null;
      if (radius !== null && (radius < 5 || radius > MAX_OFFSET_M)) refuse(`rayon de ${radius} m impossible`);
      const crossing = circle ? null : pathProblem(ctx, points);
      if (crossing) refuse(crossing);
      const geometry: MapGeometry = circle ? { type: 'Point', coordinates: points[0]! } : { type: 'LineString', coordinates: points };
      const style = mapObjectStyleSchema.parse({ affiliation: a.affiliation, color, radius });
      return { ...base, path: 'objects', body: { id, kind: a.shape, geometry, style, label, ...share(a.to) }, text: `${{ arrow: 'Flèche', line: 'Ligne', circle: 'Cercle' }[a.shape]}${label ? ` « ${label} »` : ''}`, points, isPath: !circle };
    }
    case 'moveMarker': {
      canDraw();
      const o = mine(a.ref);
      const p = resolvePlace(ctx, a.place);
      const from = middle(o.geometry);
      const shift = (pts: readonly LonLat[]) => translate(pts, p[0] - from[0], p[1] - from[1]);
      const geometry: MapGeometry =
        o.geometry.type === 'Point' ? { type: 'Point', coordinates: p } : o.geometry.type === 'LineString' ? { type: 'LineString', coordinates: shift(o.geometry.coordinates) } : { type: 'Polygon', coordinates: [shift(o.geometry.coordinates[0]!)] };
      const moved: Plan = {
        ...base, method: 'PATCH', path: `objects/${o.id}`, body: { geometry }, text: `Déplacer ${a.ref} ${o.label}`, from, objectId: o.id,
        points: geometry.type === 'Point' ? [p] : geometry.type === 'LineString' ? geometry.coordinates : geometry.coordinates[0]!, isPath: geometry.type !== 'Point',
      };
      const problem = planProblem(ctx, moved);
      return problem ? refuse(problem) : moved;
    }
    case 'removeMarker': {
      const o = mine(a.ref);
      return { ...base, method: 'DELETE', path: `objects/${o.id}`, body: null, text: `Retirer ${a.ref} ${o.label}`, from: middle(o.geometry), objectId: o.id };
    }
    case 'remember':
      return { ...base, path: null, body: null, text: textOf(a.text, 300, 'note'), needsClick: false };
    case 'none':
      return { ...base, path: null, body: null, text: '', needsClick: false };
  }
}
