import { z } from 'zod';
import { distanceMeters } from './geo.js';
import { isInSubtree, type UnitNode } from './orbat.js';
import { LEVEL, type INDIVIDUAL_ROLES } from './roles.js';

/*
 * Dispositif d'un groupe (D121) : « secteurs » (défense tous azimuts, sur place) ou « formation » (suit le chef).
 * Le serveur place chaque homme ; les appareils ne font qu'afficher sa place tant qu'il n'y est pas.
 */

export const FORMATIONS = ['line', 'column', 'wedge', 'vee', 'ell'] as const;
export type Formation = (typeof FORMATIONS)[number];
/** Écartements proposés entre deux hommes, en mètres (en dessous, le GPS n'est pas assez précis). */
export const STANCE_SPACINGS = [5, 10, 15, 20, 30] as const;

export const stanceInputSchema = z
  .object({
    kind: z.enum(['sector', 'formation']),
    shape: z.enum(FORMATIONS).nullable().default(null),
    spacing: z.number().refine((v) => (STANCE_SPACINGS as readonly number[]).includes(v), 'Écartement non proposé.'),
    /** Direction du front en degrés ; null = celle en cours, sinon le cap du chef. */
    axis: z.number().min(0).max(360).nullable().default(null),
  })
  .refine((s) => (s.kind === 'formation') === (s.shape !== null), 'Une formation a une forme, les secteurs n\'en ont pas.');
export type StanceInput = z.input<typeof stanceInputSchema>;

export const stanceSlotSchema = z.object({
  membershipId: z.uuid(),
  position: z.tuple([z.number(), z.number()]),
  /** Direction à couvrir (degrés vrais) et ouverture du secteur. */
  facing: z.number(),
  arc: z.number(),
});
export type StanceSlot = z.infer<typeof stanceSlotSchema>;

export const stanceSchema = z.object({
  leaderId: z.uuid(),
  kind: z.enum(['sector', 'formation']),
  shape: z.enum(FORMATIONS).nullable(),
  spacing: z.number(),
  axis: z.number(),
  /** Secteur que garde le chef lui-même ; null s'il commande au centre (jamais envoyé à ses hommes). */
  leader: z.object({ facing: z.number(), arc: z.number() }).nullable(),
  slots: z.array(stanceSlotSchema),
});
export type Stance = z.infer<typeof stanceSchema>;

/** Ce qu'un joueur reçoit : le dispositif qu'il commande (entier), et celui où il a une place (la sienne seulement). */
export const stanceStateSchema = z.object({ lead: stanceSchema.nullable(), mine: stanceSchema.nullable() });
export type StanceState = z.infer<typeof stanceStateSchema>;

type Role = (typeof INDIVIDUAL_ROLES)[number];

/** Place dans le repère du chef : x à droite, y vers l'avant (mètres), direction relative à l'axe. */
export interface LayoutSlot {
  x: number;
  y: number;
  facing: number;
  arc: number;
  /** Rôles voulus à cette place, du meilleur au moins bon. */
  prefs: readonly Role[];
}
export interface StanceLayout {
  /** Secteur du chef lui-même ; null quand il commande au centre. */
  leader: { facing: number; arc: number } | null;
  /** Dans l'ordre où les places se pourvoient : les plus importantes d'abord. */
  slots: LayoutSlot[];
}

const POINT: readonly Role[] = ['recon', 'rifleman', 'engineer'];
const FIRE: readonly Role[] = ['mg', 'rifleman', 'sniper'];
const NEAR_LEADER: readonly Role[] = ['radio', 'medic', 'drone', 'engineer', 'leader'];
const REAR: readonly Role[] = ['rifleman', 'engineer', 'recon', 'leader', 'medic'];
const FLANK: readonly Role[] = ['rifleman', 'sniper', 'recon', 'leader', 'engineer'];
const DIAG = Math.SQRT1_2;

/** Rang de chaque homme sur une aile, en alternant droite et gauche : 1, −1, 2, −2… */
const wings = (n: number) => Array.from({ length: n }, (_, k) => (k % 2 ? -1 : 1) * (Math.floor(k / 2) + 1));

/**
 * Places de `n` hommes autour du chef (à l'origine). Mitrailleuse sur l'avant ou les ailes, radio et médic près du
 * chef, éclaireur en pointe, un homme vers l'arrière dès que l'effectif le permet. Aucun secteur ne couvre un équipier.
 */
export function stanceLayout(kind: 'sector' | 'formation', shape: Formation | null, n: number, d: number): StanceLayout {
  const slot = (x: number, y: number, facing: number, arc: number, prefs: readonly Role[]): LayoutSlot => ({ x: x * d, y: y * d, facing, arc, prefs });
  if (n <= 0) return { leader: null, slots: [] };

  if (kind === 'sector') {
    // À deux ou trois, le chef prend lui aussi un secteur : le front.
    if (n === 1) return { leader: { facing: 0, arc: 180 }, slots: [slot(0, -1, 180, 180, REAR)] };
    if (n === 2) return { leader: { facing: 0, arc: 120 }, slots: [slot(0.5, -0.866, 120, 120, FIRE), slot(-0.5, -0.866, 240, 120, REAR)] };
    const r = 1 / (2 * Math.sin(Math.PI / n));
    const half = Math.floor(n / 2);
    const order = [0, half, ...Array.from({ length: n }, (_, i) => i).filter((i) => i !== 0 && i !== half)];
    return {
      leader: null,
      slots: order.map((i) => {
        const a = (i * 2 * Math.PI) / n;
        return slot(Math.sin(a) * r, Math.cos(a) * r, (i * 360) / n, 360 / n, i === 0 || i === half ? FIRE : FLANK);
      }),
    };
  }

  if (shape === 'column') {
    // Éclaireur en tête, chef en deuxième ; les autres couvrent un côté puis l'autre, le dernier l'arrière.
    const ahead = n >= 2 ? [slot(0, 1, 0, 90, POINT)] : [];
    const behind = n - ahead.length;
    const last = slot(0, -behind, 180, 90, REAR);
    const middle = Array.from({ length: behind - 1 }, (_, k) => slot(0, -(k + 1), k % 2 ? 270 : 90, 90, k === 0 ? NEAR_LEADER : k === 1 ? FIRE : FLANK));
    return { leader: ahead.length ? { facing: 270, arc: 90 } : { facing: 0, arc: 90 }, slots: [...ahead, last, ...middle] };
  }

  const isEnd = (w: number, all: readonly number[]) => !all.includes(w + Math.sign(w));
  const bySlotRank = (all: readonly number[]) => [...all].sort((a, b) => Number(isEnd(b, all)) - Number(isEnd(a, all)));

  if (shape === 'line') {
    const all = wings(n);
    return {
      leader: { facing: 0, arc: 60 },
      slots: bySlotRank(all).map((w) => (isEnd(w, all) ? slot(w, 0, Math.sign(w) * 45, 90, FIRE) : slot(w, 0, Math.sign(w) * 15, 60, Math.abs(w) === 1 ? NEAR_LEADER : FLANK))),
    };
  }

  if (shape === 'wedge') {
    // Équipe de feu : le chef est la pointe. Groupe : un éclaireur en pointe, le chef derrière lui.
    const apex = n > 3;
    const guard = n >= 6;
    const all = wings(n - Number(apex) - Number(guard));
    const top = apex ? 1 : 0;
    const arms = all.map((w) => {
      const m = Math.abs(w);
      return slot(w * DIAG, top - m * DIAG, Math.sign(w) * (m > 1 && isEnd(w, all) ? 120 : 60), 90, m === 1 ? FIRE : FLANK);
    });
    return {
      leader: apex ? null : { facing: 0, arc: 90 },
      slots: [...(apex ? [slot(0, 1, 0, 90, POINT)] : []), ...arms.slice(0, 2), ...(guard ? [slot(0, -1, 180, 90, NEAR_LEADER)] : []), ...arms.slice(2)],
    };
  }

  if (shape === 'vee') {
    // Ouvert vers l'avant, chef à la base : les feux aux deux pointes, un homme vers l'arrière.
    const guard = n >= 5;
    const all = wings(n - Number(guard));
    const arms = bySlotRank(all).map((w) => {
      const m = Math.abs(w);
      return isEnd(w, all) ? slot(w * DIAG, m * DIAG, Math.sign(w) * 15, 90, FIRE) : slot(w * DIAG, m * DIAG, Math.sign(w) * 100, 80, m === 1 ? NEAR_LEADER : FLANK);
    });
    return { leader: { facing: 0, arc: 60 }, slots: [...arms, ...(guard ? [slot(0, -1, 180, 90, REAR)] : [])] };
  }

  // L (embuscade) : grande branche face à l'objectif, petite branche à droite qui le prend en enfilade.
  const guard = n >= 6;
  const short = Math.max(1, Math.round(n / 3));
  const all = wings(n - short - Number(guard)).map((w) => -w);
  const right = Math.max(0, ...all);
  const top = DIAG + short - 1;
  const corner = right + DIAG;
  // Limite droite de chacun : 10° avant le bout de la petite branche.
  const front = (x: number, prefs: readonly Role[]) => {
    const hi = Math.min(45, (Math.atan2(corner - x, top) * 180) / Math.PI - 10);
    return slot(x, 0, (hi - 45) / 2, hi + 45, prefs);
  };
  const me = front(0, []);
  return {
    leader: { facing: me.facing, arc: me.arc },
    slots: [
      ...Array.from({ length: short }, (_, j) => slot(corner, DIAG + j, -70, 40, j === 0 ? FIRE : FLANK)),
      ...bySlotRank(all).map((w) => front(w, Math.abs(w) === 1 ? NEAR_LEADER : FLANK)),
      ...(guard ? [slot(0, -1, 180, 90, REAR)] : []),
    ],
  };
}

export interface StanceMan {
  id: string;
  role: string;
  position: [number, number] | null;
}

/** Pourvoit les places dans l'ordre : le rôle voulu d'abord, le plus proche à rôle égal. Rend les identifiants, place par place. */
export function assignSlots(slots: readonly LayoutSlot[], men: readonly StanceMan[], place: (s: LayoutSlot) => [number, number]): string[] {
  const left = [...men];
  return slots.flatMap((s) => {
    const at = place(s);
    const score = (m: StanceMan) => {
      const rank = s.prefs.indexOf(m.role as Role);
      const away = m.position ? distanceMeters({ lon: m.position[0], lat: m.position[1] }, { lon: at[0], lat: at[1] }) : 90_000;
      return (rank < 0 ? s.prefs.length : rank) * 100_000 + Math.min(away, 90_000);
    };
    let best = 0;
    left.forEach((m, i) => {
      if (score(m) < score(left[best]!)) best = i;
    });
    return left.splice(best, 1).map((m) => m.id);
  });
}

const rad = Math.PI / 180;
const norm = (a: number) => ((a % 360) + 360) % 360;
/** Écart signé de `from` vers `to`, entre −180 et 180. */
export const turn = (from: number, to: number) => norm(to - from + 180) - 180;

/** Point à x mètres à droite et y mètres devant `origin`, face à `axis`. */
export function placeFrom([lon, lat]: readonly [number, number], axis: number, x: number, y: number): [number, number] {
  const [s, c] = [Math.sin(axis * rad), Math.cos(axis * rad)];
  return [lon + (x * c + y * s) / (111_320 * Math.cos(lat * rad)), lat + (y * c - x * s) / 111_320];
}

function courseOf(a: readonly [number, number], b: readonly [number, number]): number {
  return norm(Math.atan2((b[0] - a[0]) * Math.cos(a[1] * rad), b[1] - a[1]) / rad);
}
const meters = (a: readonly [number, number], b: readonly [number, number]) => distanceMeters({ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] });

/** Longueur d'un tronçon de route du chef : en dessous, son cap ne veut rien dire (tremblement GPS, pas de côté). */
export const LEG_METERS = 12;
/** Écart de route suivi en douceur ; au-delà, c'est peut-être une nouvelle direction. */
const DRIFT = 25;
const AGREE = 30;
/** Vitesse de rotation du dispositif (degrés par seconde) : les hommes de l'aile doivent pouvoir suivre. */
const TURN_RATE = 5;
/** Le chef bouge librement dans ce rayon sans entraîner le dispositif. */
const LEASH = 4;

export interface StanceTrack {
  axis: number;
  anchor: [number, number];
  /** Début du tronçon en cours. */
  pivot: [number, number];
  /** Route différente vue sur le dernier tronçon, à confirmer. */
  candidate: number | null;
  /** Nouvelle direction engagée : le dispositif tourne vers elle. */
  target: number | null;
  at: number;
}

export const newTrack = (axis: number, anchor: [number, number], at: number): StanceTrack => ({ axis: norm(axis), anchor, pivot: anchor, candidate: null, target: null, at });

/**
 * Le chef a bougé. Le dispositif suit sa position et s'oriente sur sa **route**, jamais sur le cap de son téléphone :
 * un écart faible est suivi en douceur ; un virage n'est engagé qu'après deux tronçons dans la même nouvelle direction,
 * puis la rotation est progressive. Un pas de côté ou un demi-tour de quelques mètres ne fait rien tourner. Pur.
 */
export function followLeader(t: StanceTrack, pos: [number, number], accuracy: number | null, at: number): StanceTrack {
  if (accuracy !== null && accuracy > 30) return t;
  let { axis, anchor, pivot, candidate, target } = t;
  const away = meters(anchor, pos);
  if (away > LEASH) anchor = placeFrom(pos, courseOf(pos, anchor), 0, LEASH);
  if (meters(pivot, pos) >= LEG_METERS) {
    const course = courseOf(pivot, pos);
    pivot = pos;
    const off = turn(target ?? axis, course);
    if (Math.abs(off) <= DRIFT) {
      candidate = null;
      if (target === null) axis = norm(axis + off / 2);
      else target = norm(target + off / 2);
    } else if (candidate !== null && Math.abs(turn(candidate, course)) <= AGREE) {
      target = norm(candidate + turn(candidate, course) / 2);
      candidate = null;
    } else candidate = course;
  }
  if (target !== null) {
    const rest = turn(axis, target);
    const step = Math.min(Math.abs(rest), 60, (TURN_RATE * Math.max(0, at - t.at)) / 1000);
    axis = norm(axis + Math.sign(rest) * step);
    if (Math.abs(rest) - step < 0.5) target = null;
  }
  return { axis, anchor, pivot, candidate, target, at };
}

/** Fantôme affiché ? Il s'efface à l'arrivée et ne revient que si l'homme s'écarte franchement (hystérésis). */
export function ghostShown(was: boolean, away: number, spacing: number): boolean {
  const near = Math.min(8, Math.max(4, spacing / 2));
  return away > (was ? near : near * 1.8);
}

/** Unités dont les membres forment le groupe du chef : la sienne et ses équipes ; une section reste limitée à son noyau. */
export function stanceUnits(units: ReadonlyArray<UnitNode & { kind: string }>, unitId: string): string[] {
  const own = units.find((u) => u.id === unitId);
  return !own ? [] : own.kind === 'section' ? [unitId] : units.filter((u) => isInSubtree(units, unitId, u.id)).map((u) => u.id);
}

/** Chef désigné de l'unité, ou grade de chef de groupe et plus dans cette unité. */
export const canLeadStance = (m: { membershipId: string; level: number }, unit: { leaderMembershipId: string | null } | undefined): boolean =>
  !!unit && (unit.leaderMembershipId === m.membershipId || m.level <= LEVEL.squadLeader);
