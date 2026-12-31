import { reflectionSchema } from './plan';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { FLAG_PERKS, hasBannedWord, isInSubtree, mapObjectStyleSchema, MARKER_AFFILIATIONS, PERK_IDS, type LiveMember, type LiveUnit, type MapGeometry, type MapObject } from '@bse/shared';
import { bearing, destination, distance, translate, type LonLat } from '@web/objects/geometry';
import { copiesOf, distinct, readersOf } from './audience';
import { plain } from './emergency';
import { insideLimits, insideRing, zoneRing } from './limits';
import { brProblem, flagIssue, howTo, PERK_NAME, perkProblem, perkRuns, targetOf } from './mode';
import type { CampState, Limits, Plan } from './protocol';
import { commands, orderProblem, without } from './sharing';
import { middle, nameOf, type Refs } from './summary';
import type { Ground } from './terrain/ground';

/*
 * Ce que l'IA peut faire, et rien d'autre. Elle ne donne que des références ; le code calcule les coordonnées et
 * vérifie tout. Une action refusée l'est avec sa raison, jamais corrigée en silence.
 */

/** Icônes proposées à l'IA : clés du catalogue de MapLink. */
import { ownUnit } from './forces';

export const ICONS = {
  infantry: 'infanterie', 'infantry-motorized': 'infanterie motorisée', 'anti-tank': 'antichar', sniper: 'tireur d\'élite', reco: 'reconnaissance', 'mechanized-armor': 'blindé', transportation: 'transport', mortar: 'mortier', command: 'commandement', uav: 'drone',
  'structure-bunker': 'bunker', 'structure-foxhole': 'trou de combat', 'structure-outpost': 'poste avancé', 'structure-roadblock': 'barrage routier', 'contact-point': 'point de contact',
  'rally-point': 'point de ralliement', 'firing-point': 'position de tir', 'hide-point': 'cachette', 'checkpoint-point': 'point de contrôle', 'waypoint-point': 'point de passage',
  'interest-point': 'point d\'intérêt', 'target-point': 'cible', 'casualty-collect-point': 'regroupement des touchés', 'ammunition-supply-point': 'ravitaillement en munitions',
  'sf': 'forces spéciales',
  'medical': 'médical',
  'engineer': 'génie',
  'radio': 'radio',
  'relay-radio': 'relais radio',
  'uav-operator': 'télépilote de drone',
  'structure-fob': 'base avancée',
  'rendezvous-point': 'point de rendez-vous',
  'rescue-control-point': 'point de secours',
  'ambulance-exhange-point': 'relais ambulance',
  'destroy-target-point': 'objectif à détruire',
  'coordination-point': 'point de coordination',
  'passage-point': 'point de franchissement',
  'rearm-refuel-ressuply-point': 'ravitaillement',
  'reload-point': 'point de rechargement',
  'start-point': 'point de départ',
  'survey-control-point': 'point topographique',
  'traffic-control-post': 'poste de circulation',
  'nato-airborne': 'parachutistes',
  'nato-air-assault': 'assaut aérien',
  'nato-armored-reco': 'reconnaissance blindée',
  'nato-armor': 'unité blindée',
  'nato-sof': 'opérations spéciales',
  'nato-eod': 'démineurs',
  'nato-artillery': 'artillerie',
  'nato-artillery-observer': 'observateur d\'artillerie',
  'nato-air-defense': 'défense antiaérienne',
  'nato-aviation': 'aviation',
  'nato-tank': 'char',
  'nato-apc': 'transport de troupes blindé',
  'nato-ifv': 'véhicule de combat d\'infanterie',
  'nato-utility-vehicle': 'véhicule léger',
  'nato-truck': 'camion',
  'nato-ambulance': 'ambulance',
  'nato-engineer-vehicle': 'véhicule du génie',
  'nato-helicopter': 'hélicoptère',
  'nato-heavy-mg': 'mitrailleuse lourde',
  'nato-light-mg': 'mitrailleuse',
  'nato-grenade-launcher': 'lance-grenades',
  'nato-rocket-launcher': 'lance-roquettes',
  'nato-at-missile': 'missile antichar',
  'nato-at-gun': 'canon antichar',
  'nato-mortar-tube': 'tube de mortier',
  'nato-howitzer': 'obusier',
  'nato-mlrs': 'lance-roquettes multiple',
  'nato-sam': 'missile sol-air',
  'nato-flamethrower': 'lance-flammes',
  'nato-mine': 'mine',
  'nato-ied': 'engin explosif',
  'task-seize': 's\'emparer',
  'task-secure': 'sécuriser',
  'task-occupy': 'occuper',
  'task-clear': 'nettoyer',
  'task-destroy': 'détruire',
  'task-neutralize': 'neutraliser',
  'task-block': 'barrer',
  'task-fix': 'fixer',
  'task-isolate': 'isoler',
  'task-breach': 'ouvrir une brèche',
  'task-bypass': 'contourner',
  'task-support-by-fire': 'appui par le feu',
  'task-attack-by-fire': 'attaque par le feu',
} as const;
const ICON_KEYS = Object.keys(ICONS) as [keyof typeof ICONS, ...(keyof typeof ICONS)[]];

export const MAX_OWN_OBJECTS = 15;
const MAX_TEXT = 500;
const MAX_LABEL = 60;
const MAX_OFFSET_M = 2000;

const place = z.object({ ref: z.string(), bearingDeg: z.number().nullable(), distanceM: z.number().nullable() });
type Place = z.infer<typeof place>;
const affiliation = z.enum(MARKER_AFFILIATIONS);
/** Nom d'un joueur de l'équipe, ou d'une unité pour un repère ; null = toute l'équipe. */
const to = z.string().nullable();

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('say'), channel: z.enum(['team', 'command', 'dm', 'discord']), to, text: z.string() }),
  z.object({ type: z.literal('order'), unit: z.string(), text: z.string(), place: place.nullable() }),
  z.object({ type: z.literal('addMarker'), icon: z.enum(ICON_KEYS), affiliation, label: z.string(), comment: z.string(), place, to }),
  z.object({ type: z.literal('addDrawing'), shape: z.enum(['arrow', 'line', 'circle', 'polygon']), places: z.array(place).min(1).max(8), radiusM: z.number().nullable(), label: z.string(), affiliation, to }),
  z.object({ type: z.literal('moveMarker'), ref: z.string(), place }),
  z.object({ type: z.literal('removeMarker'), ref: z.string() }),
  z.object({ type: z.literal('perk'), perk: z.enum(PERK_IDS), place: place.nullable() }),
  z.object({ type: z.literal('remember'), text: z.string() }),
  z.object({ type: z.literal('none'), reason: z.string() }),
]);
export type Action = z.infer<typeof actionSchema>;
/**
 * La réflexion d'abord : le modèle écrit dans l'ordre du schéma, donc il compare avant de choisir. Sa réflexion libre, essayée
 * avec gemma4:26b, prenait une minute sans finir ; celle-ci coûte quelques secondes. `reason` : pour l'orga.
 */
export const replySchema = z.object({ reflexion: reflectionSchema.default({ situation: '', options: [], choix: '' }), reason: z.string(), actions: z.array(actionSchema).min(1).max(4) });

export interface Context {
  state: CampState;
  limits: Limits;
  refs: Refs;
  /** Lieux du dernier résumé. */
  places: ReadonlyMap<string, LonLat>;
  /** Le terrain, s'il est analysé. */
  ground?: Ground | null;
  /** Un salon Discord est relié à ce camp. */
  discord?: boolean;
  terrain?: { twins: ReadonlyMap<string, string> };
  /** Heure du serveur. */
  now?: number;
  /** Consignes de l'orga traitées dans ce tour : elles peuvent rendre à l'IA une unité que l'autre commandant employait. */
  asked?: readonly string[];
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

/** Où l'on n'envoie pas de joueurs, même si l'endroit est permis : hors de la zone de combat, ou hors du Battle Royale. */
export function goalProblem({ state, limits, now = Date.now() }: Pick<Context, 'state' | 'limits' | 'now'>, p: LonLat): string | null {
  const { combat } = limits;
  // Un touché doit pouvoir rejoindre sa réapparition.
  const spared = () => state.zones.some((z) => (z.type === 'respawn' || z.type === 'safe') && insideRing(p, zoneRing(z) ?? []));
  if (combat && !insideRing(p, combat.ring) && !spared()) return `lieu hors de votre zone de combat « ${combat.name} »`;
  return brProblem(state, p, now);
}
/** Le code peut-il proposer ce point à des joueurs ? */
export const mayGo = (ctx: Pick<Context, 'state' | 'limits' | 'now'>, p: LonLat): boolean => (!ctx.limits.source || insideLimits(ctx.limits, p)) && !goalProblem(ctx, p);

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
  const ref = /^[UMZFLPSK]\d+\b/.exec(t)?.[0];
  if (ref) return ref;
  const named = (state.live?.units ?? []).filter((u) => u.name.toLowerCase() === t.toLowerCase());
  if (named.length === 1) return refs.of('U', named[0]!.id);
  // « Bravo-1 », le joueur, au lieu de « Bravo », son unité.
  const who = (state.live?.members ?? []).filter((m) => m.unitId && [m.callsign, m.nickname].some((n) => n?.toLowerCase() === t.toLowerCase()));
  return who.length === 1 ? refs.of('U', who[0]!.unitId!) : t;
}

/** Unité nommée en tête d'un texte : « Alpha 1, avancez » désigne Alpha 1, pas Alpha. */
function addressed(text: string, units: readonly LiveUnit[]): LiveUnit | null {
  const t = plain(text).replace(/^ (?:equipe|groupe|section|unite) /, ' ');
  return units.filter((u) => t.startsWith(plain(u.name))).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

export function resolvePlace(ctx: Context, p: Place): LonLat {
  // Un joueur sans unité n'a pas de référence dans le résumé : son nom vaut sa position.
  const loose = (ctx.state.live?.members ?? []).filter((m) => m.unitId === null && m.position && m.teamId === ctx.state.profile.team?.id && [m.callsign, m.nickname].some((n) => n && plain(n) === plain(p.ref)));
  const origin = ctx.places.get(refIn(ctx, p.ref)) ?? (loose.length === 1 ? ([loose[0]!.position!.lon, loose[0]!.position!.lat] as LonLat) : refuse(`lieu inconnu : ${p.ref}`));
  const offset = p.distanceM ?? 0;
  if (offset < 0 || offset > MAX_OFFSET_M) refuse(`décalage de ${offset} m impossible`);
  if (offset > 0 && p.bearingDeg === null) refuse('décalage sans azimut');
  const point = offset ? destination(origin, (((p.bearingDeg ?? 0) % 360) + 360) % 360, offset) : origin;
  const problem = placeProblem(ctx, point);
  return problem ? refuse(problem) : point;
}

/** Points d'un plan à recontrôler à l'envoi : l'orga a pu tracer une zone interdite entre-temps. */
export function planProblem(ctx: Pick<Context, 'state' | 'limits' | 'ground'>, plan: Plan): string | null {
  const problem = plan.points.map((p) => placeProblem(ctx, p)).find((x) => x) ?? (plan.isPath ? pathProblem(ctx, plan.points) : null);
  if (problem) return problem;
  const ground = plan.goal && (goalProblem(ctx, plan.goal.at) ?? ctx.ground?.problem(plan.goal.at, plan.goal.chosen));
  if (ground) return ground;
  if (plan.objectId && !ctx.state.objects.some((o) => o.id === plan.objectId)) return 'cet élément n\'existe plus';
  return null;
}

const textOf = (s: string, max: number, what: string, refs: Refs): string => {
  const t = s.trim();
  if (!t) refuse(`${what} vide`);
  if (hasBannedWord(t)) refuse(`${what} insultant`);
  // Les joueurs ne connaissent pas les références du résumé.
  // Seules celles qui existent : « P90 » ou « M4 » sont d'abord des répliques.
  const ref = [...t.matchAll(/\b[UMZFLPSK]\d{1,3}\b/g)].find((m) => refs.idOf(m[0]));
  if (ref && what !== 'note') refuse(`${what} avec une référence interne (${ref[0]}), à remplacer par un nom ou une direction`);
  if (t.length > max) refuse(`${what} trop long (${t.length} caractères sur ${max})`);
  // C'est de l'airsoft : un nom d'arme réelle, repris d'un joueur, ne part jamais tel quel.
  return t.replace(/\b(?:AK[- ]?(?:47|74)|kalachnikovs?)\b/gi, 'répliques');
};

/** Ordre donné sur la position d'une unité, sans décalage : elle reste où elle est. */
const staysPut = (ctx: Context, p: Place) => !p.distanceM && refIn(ctx, p.ref).startsWith('U');

const INDOORS = /\b(?:dans|(?:r)?entre[rz]?|penetre[rz]?|occupe[rz]?|investisse[rz]?|a l interieur|interieur)\b(?: \w+){0,4}? (?:batiment|maison|grange|hangar|garage|cabane|remise|bergerie|etable|ruine|chapelle|eglise|ecole|usine|moulin|chateau|immeuble|appartement|cave|grenier)s?\b/;
export const SCANS = /\b(?:captur\w*|scan\w*)\b/;
const TAKES = /\b(?:captur\w*|scan\w*|prenez|emparez)\b/;
const NEGATED = /\b(?:ne|n|pas|aucun|aucune|jamais|sans|interdit|interdite|interdits|interdites|interdiction|defense|hors|evitez)\b/;
/**
 * Le texte fait-il entrer des joueurs quelque part ? Une maison est privée et peut être dangereuse : le modèle en a déjà
 * inventé une d'ouverte. Phrase par phrase, une négation suffit à lever le doute.
 */
export const sendsIndoors = (text: string): boolean => text.split(/[.!?;\n]+/).map((s) => plain(s)).some((s) => INDOORS.test(s) && !NEGATED.test(s));

const MOVES = /\b(?:progressez|avancez|rejoignez|rendez vous|dirigez vous|deplacez vous|gagnez|contournez|debordez|suivez|foncez|infiltrez|prenez position|attaquez|(?:engagez|lancez|donnez|montez a) l assaut|(?:utilisez|empruntez) l itineraire)\b/;
/** Mouvement demandé : sans lieu, le joueur ne saurait pas où aller. « Repliez-vous » se passe de lieu. */
const sendsAway = (text: string): boolean => text.split(/[.!?;\n]+/).map(plain).some((s) => MOVES.test(s) && !NEGATED.test(s));

/** Retrait d'un objet du bot, décidé par l'IA ou par le ménage du code. */
export const removal = (s: CampState, o: MapObject, text: string): Plan => ({
  id: randomUUID(), method: 'DELETE', path: `objects/${o.id}`, body: null, also: copiesOf(s, o).map((x) => ({ path: `objects/${x.id}`, body: null })), text, points: [], isPath: false, goal: null, from: middle(o.geometry), objectId: o.id, needsClick: true,
});

const COPIED_WORDS = 5;
/** Ce qui ne sort jamais vers Discord, un service tiers : nom d'un joueur, case où il se trouve, copie de son message. */
export function discordProblem(state: CampState, text: string): string | null {
  const t = plain(text);
  const units = new Set((state.live?.units ?? []).map((u) => plain(u.name)));
  const me = state.profile.membershipId;
  const names = (state.live?.members ?? []).filter((m) => m.membershipId !== me).flatMap((m) => [m.callsign, m.nickname]);
  const name = names.find((n) => n && plain(n).trim().length > 2 && !units.has(plain(n)) && t.includes(plain(n)));
  if (name) return `sur Discord, aucun nom de joueur (« ${name} ») : dites le nom de l'unité`;
  if (/ case [a-z]{1,2} ?\d{1,3} /.test(t)) return 'sur Discord, aucune case du quadrillage';
  const copied = state.messages.some((m) => m.senderMembershipId !== me && plain(m.body).trim().split(' ').length >= COPIED_WORDS && t.includes(plain(m.body)));
  return copied ? 'sur Discord, aucune copie d\'un message de joueur' : null;
}

const MIN_AREA_M2 = 200;
/** Sommets rangés autour du centre : donnés dans le désordre par le modèle, ils feraient une zone croisée. */
function around(points: readonly LonLat[]): LonLat[] {
  const center: LonLat = [points.reduce((a, p) => a + p[0], 0) / points.length, points.reduce((a, p) => a + p[1], 0) / points.length];
  return [...points].sort((a, b) => bearing(center, a) - bearing(center, b));
}
function areaOf(points: readonly LonLat[]): number {
  const ring = around(points);
  const o = ring[0]!;
  const xy = ring.map((p) => {
    const [d, b] = [distance(o, p), (bearing(o, p) * Math.PI) / 180];
    return [d * Math.sin(b), d * Math.cos(b)] as const;
  });
  return Math.abs(xy.reduce((sum, [x, y], i) => sum + x * xy[(i + 1) % xy.length]![1] - xy[(i + 1) % xy.length]![0] * y, 0)) / 2;
}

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
  const now = ctx.now ?? Date.now();
  const id = randomUUID();
  const base = { id, method: 'POST' as const, points: [] as LonLat[], isPath: false, goal: null, from: null, objectId: null, needsClick: true };

  const words = (s: string, max: number, what: string) => textOf(s, max, what, refs);
  const optional = (s: string, max: number, what: string) => (s.trim() ? words(s, max, what) : '');
  /** Des joueurs iront là : le sol compte. Une unité qui reste où elle est a raison contre la carte. */
  const goalAt = (p: Place, at: LonLat): Plan['goal'] => {
    const chosen = (p.distanceM ?? 0) > 0;
    if (staysPut(ctx, p)) return null;
    const problem = goalProblem(ctx, at) ?? ctx.ground?.problem(at, chosen);
    if (problem) refuse(`${problem} : choisissez un lieu L ou P`);
    return { at, chosen };
  };
  const player = (name: string): LiveMember => {
    const wanted = name.trim().toLowerCase();
    const found = (state.live?.members ?? []).filter((m) => m.membershipId !== me && m.teamId === state.profile.team?.id && [m.callsign, m.nickname].some((n) => n?.toLowerCase() === wanted));
    return found.length === 1 ? found[0]! : refuse(found.length ? `plusieurs joueurs s'appellent « ${name} »` : `joueur inconnu : « ${name} »`);
  };
  /** Envoi d'un repère : à toute l'équipe, ou un exemplaire privé par joueur concerné. */
  const posted = (body: object, to: string | null, common: boolean): Pick<Plan, 'path' | 'body' | 'also'> & { seenBy: string } => {
    const unit = to === null ? undefined : (state.live?.units ?? []).find((u) => u.id === refs.idOf(refIn(ctx, to)) && (/^U\d+$/.test(to.trim()) || plain(u.name) === plain(to)));
    const ids = to === null ? null : unit ? readersOf(state, unit.id) : [player(to).membershipId];
    if (to !== null && common) refuse('ennemi, danger et regroupement se montrent à toute l\'équipe : "to" vaut null');
    if (!ids) return { path: 'objects', body: { ...body, id, shareScope: 'team', recipientMembershipId: null }, seenBy: '' };
    const [first, ...rest] = ids.map((x, i) => ({ path: 'objects', body: { ...body, id: i ? randomUUID() : id, shareScope: 'player', recipientMembershipId: x } }));
    return { ...first!, also: rest, seenBy: `, pour ${unit?.name ?? to}` };
  };
  /** Essayé avec Qwen : « Axe d'attaque Bravo » partait à toute l'équipe. Un chemin ou un poste au nom d'une seule unité est pour elle. */
  const ownerOfLabel = (label: string): string | null => {
    const named = (state.live?.units ?? []).filter((u) => plain(label).includes(plain(u.name))).sort((x, y) => y.name.length - x.name.length);
    return named[0] && named.every((u) => plain(named[0]!.name).includes(plain(u.name))) ? refs.of('U', named[0].id) : null;
  };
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
    if (distinct(state).filter((o) => o.ownerMembershipId === me).length >= MAX_OWN_OBJECTS) refuse(`déjà ${MAX_OWN_OBJECTS} éléments à vous sur la carte`);
  };

  switch (a.type) {
    case 'say': {
      const recipient = a.channel === 'dm' ? player(a.to ?? refuse('message privé sans destinataire')) : null;
      // Essayé : il parlait à son unité, où il est seul, comme à une équipe sur le terrain. Ces phrases ne partent pas.
      const ghosts = (state.live?.units ?? []).filter((u) => ownUnit(state, u.id)).map((u) => plain(u.name));
      const spoken = a.text.split(/(?<=[.!?])\s+/).filter((x) => !ghosts.some((g) => plain(x).includes(g))).join(' ');
      const body = words(spoken, MAX_TEXT, 'texte');
      if (sendsIndoors(body)) refuse('un message ne peut pas envoyer quelqu\'un dans un bâtiment : donnez un ordre vers un lieu « bâtiment ouvert », ou dites que l\'entrée est interdite');
      // « commandement » : on y demande une aide à l'autre commandant, on n'y ordonne pas à ses hommes.
      if (a.channel !== 'command') {
        const barred = (state.live?.units ?? []).filter((u) => orderProblem(state, u.id, now, { asked: ctx.asked }));
        const first = barred.find((u) => commands(without(state, body, [u.name]), [u.name], true));
        if (first) refuse(`message qui commande : ${orderProblem(state, first.id, now, { asked: ctx.asked })}`);
      }
      if (a.channel === 'discord') {
        if (!ctx.discord) refuse('aucun salon Discord relié');
        const problem = discordProblem(state, body);
        if (problem) refuse(problem);
        return { ...base, path: 'discord', body: { text: `${state.profile.callsign ?? state.profile.nickname} : ${body}` }, text: `[Discord] ${body}`, needsClick: commands(body, (state.live?.units ?? []).map((u) => u.name)) };
      }
      const where = { team: 'équipe', command: 'commandement', dm: `privé à ${recipient ? nameOf(recipient) : ''}` }[a.channel];
      return { ...base, path: 'messages', body: { id, channel: a.channel, body, recipientMembershipId: recipient?.membershipId ?? null }, text: `[${where}] ${body}`, needsClick: commands(body, (state.live?.units ?? []).map((u) => u.name)) };
    }
    case 'order': {
      const all = a.unit === 'all';
      const units = state.live?.units ?? [];
      const known = all ? null : units.find((u) => u.id === refs.idOf(refIn(ctx, a.unit)));
      // Un joueur nommé au lieu d'une unité, souvent parce qu'il n'est dans aucune : l'ordre part à la sienne, sinon à l'équipe, avec son nom devant.
      const wanted = plain(a.unit).trim();
      const mates = all || known ? [] : (state.live?.members ?? []).filter((m) => m.membershipId !== me && m.teamId === state.profile.team?.id && [m.callsign, m.nickname].some((n) => n && plain(n).trim() === wanted));
      const man = mates.length === 1 ? mates[0]! : null;
      const unit = all ? null : (known ?? (man ? (units.find((u) => u.id === man.unitId) ?? null) : refuse(`unité inconnue : ${a.unit}`)));
      // gemma4:26b confond la référence U1 et l'unité « Alpha 1 » : l'ordre partirait à une autre unité que celle qu'il nomme.
      const named = unit && [a.unit.replace(/^U\d+/, ''), a.text].map((t) => addressed(t, units)).find((u) => u && !isInSubtree(units, u.id, unit.id));
      if (named) refuse(`l'ordre est pour ${unit.name}, mais il nomme ${named.name} : mettez dans "unit" le nom exact de l'unité voulue`);
      // Essayé : pour une relève, il se trompe parfois d'unité et envoie Alpha 1 relever Alpha 1.
      const relieved = unit && (/ (?:prendre|prenez|assure[rz]|reprenez) (?:la |sa )?(?:position|place|releve) (?:de |d |du |des )?(.*)/.exec(plain(a.text))?.[1] ?? / (?:releve[rz]|remplace[rz]) (.*)/.exec(plain(a.text))?.[1]);
      if (unit && relieved && ` ${relieved}`.startsWith(plain(unit.name))) refuse(`${unit.name} ne peut pas se relever elle-même : donnez cet ordre à l'unité qui prend sa place`);
      const targets = (state.live?.members ?? []).filter((m) => m.membershipId !== me && m.teamId === state.profile.team?.id && (!unit || (m.unitId !== null && isInSubtree(units, unit.id, m.unitId))));
      if (!targets.length) refuse('personne dans cette unité');
      const theirs = man && !unit ? null : orderProblem(state, unit?.id ?? null, now, { asked: ctx.asked });
      if (theirs) refuse(theirs);
      // gemma4:26b écrit souvent "ref": "null" pour dire « sans lieu ».
      const place = a.place?.ref.trim().toLowerCase() === 'null' ? null : a.place;
      const twin = place && ctx.terrain?.twins.get(refIn(ctx, place.ref));
      if (twin) refuse(twin);
      const p = place && resolvePlace(ctx, place);
      if (!p && ctx.limits.source && sendsAway(a.text)) refuse('ordre de mouvement sans lieu : donnez dans "place" le L, le P ou la référence où aller');
      // Rappel ajouté par le code : la sécurité ne dépend pas de ce que le modèle pense à écrire.
      const inside = p !== null && ctx.ground?.setting(p) === 'bâtiment';
      if (sendsIndoors(a.text) && !inside) refuse('on n\'entre que dans un « bâtiment ouvert », donné comme lieu de l\'ordre');
      // Le joueur lit le texte et suit la carte : les deux doivent dire la même chose. 500 m : on peut surveiller un lieu d'un peu loin.
      const elsewhere = p && !staysPut(ctx, place!) ? (ctx.ground?.otherPlace(a.text, p, inside ? 400 : 500) ?? null) : null;
      if (elsewhere) refuse(inside ? `le texte parle de « ${elsewhere} », mais ce bâtiment ouvert est ailleurs : aucun n'est ouvert là-bas` : `le texte parle de « ${elsewhere} », mais le lieu donné en est à plus de 500 m : si c'est bien là que vous l'envoyez, prenez le L ou le P de cet endroit ; sinon retirez ce nom du texte`);
      const warn = !p ? '' : inside ? ` Seul bâtiment permis : ${ctx.ground!.landmark(p) ?? 'celui marqué sur la carte'}.` : ctx.ground?.nearClosed(p) && !plain(a.text).includes('entrez dans aucun batiment') ? ' N\'entrez dans aucun bâtiment.' : '';
      // Un drapeau verrouillé fait courir pour rien ; un drapeau prenable se prend d'une façon précise.
      const flag = p && !place!.distanceM ? state.flags.find((f) => f.id === refs.idOf(refIn(ctx, place!.ref))) : undefined;
      const issue = flag && TAKES.test(plain(a.text)) ? flagIssue(state, flag, now) : null;
      if (issue && flag!.ownerTeamId !== state.profile.team?.id) refuse(`le drapeau « ${flag!.name} » n'est pas prenable maintenant : ${issue}`);
      if (flag && flag.ownerTeamId === state.profile.team?.id && SCANS.test(plain(a.text))) refuse(`le drapeau « ${flag.name} » est déjà à nous : faites-le tenir, pas scanner`);
      const target = flag && unit && !plain(a.text).includes(' qr code ') ? targetOf(state, flag.id, unit.id, now) : null;
      const body = words(a.text.trim() && `${man ? `${nameOf(man)} : ` : ''}${a.text.trim()}${target ? ` ${howTo(state, target)}` : ''}${warn}`, MAX_TEXT, 'ordre');
      return {
        ...base,
        path: 'orders',
        body: { id, unitId: unit?.id ?? null, body, position: p && { lon: p[0], lat: p[1] } },
        text: `Ordre à ${unit ? unit.name : man ? nameOf(man) : 'toute l\'équipe'} : ${body}`,
        points: p ? [p] : [],
        goal: p && goalAt(place!, p),
        from: unit ? (ctx.places.get(refs.of('U', unit.id)) ?? null) : null,
      };
    }
    case 'addMarker': {
      room();
      const p = resolvePlace(ctx, a.place);
      const style = mapObjectStyleSchema.parse({ iconKey: a.icon, affiliation: a.affiliation });
      const label = words(a.label, MAX_LABEL, 'nom');
      const { seenBy, ...post } = posted({ kind: 'marker', geometry: { type: 'Point', coordinates: p }, style, label, comment: optional(a.comment, MAX_TEXT, 'commentaire') }, a.to ?? (a.affiliation === 'friend' && ['waypoint-point', 'hide-point'].includes(a.icon) ? ownerOfLabel(label) : null), a.affiliation !== 'friend' || a.icon === 'rally-point' || a.icon === 'casualty-collect-point');
      return { ...base, ...post, text: `Marqueur « ${label} » (${ICONS[a.icon]})${seenBy}`, points: [p], goal: a.affiliation === 'friend' ? goalAt(a.place, p) : null };
    }
    case 'addDrawing': {
      room();
      const points = a.places.map((x) => resolvePlace(ctx, x));
      const label = optional(a.label, MAX_LABEL, 'nom');
      const color = { friend: '#3B82F6', hostile: '#EF4444', neutral: '#22C55E', unknown: '#FFD24D' }[a.affiliation];
      const circle = a.shape === 'circle';
      if (circle && points.length !== 1) refuse('un cercle n\'a qu\'un lieu');
      const zone = a.shape === 'polygon';
      if (zone && points.length < 3) refuse('une zone demande au moins trois lieux');
      if (!circle && points.length < 2) refuse('un trait demande au moins deux lieux');
      if (zone && areaOf(points) < MIN_AREA_M2) refuse('cette zone est trop petite ou plate : écartez ses lieux');
      const radius = circle ? (a.radiusM ?? 0) : null;
      if (radius !== null && (radius < 5 || radius > MAX_OFFSET_M)) refuse(`rayon de ${radius} m impossible`);
      const goal = a.shape === 'arrow' && a.affiliation === 'friend' ? goalAt(a.places.at(-1)!, points.at(-1)!) : null;
      // Le chemin de l'ennemi et le bord d'une zone n'envoient personne à travers une zone interdite.
      const walked = !circle && !zone && a.affiliation !== 'hostile';
      const crossing = walked ? pathProblem(ctx, points) : null;
      if (crossing) refuse(crossing);
      const ring = zone ? around(points) : [];
      const geometry: MapGeometry = circle ? { type: 'Point', coordinates: points[0]! } : zone ? { type: 'Polygon', coordinates: [[...ring, ring[0]!]] } : { type: 'LineString', coordinates: points };
      const style = mapObjectStyleSchema.parse({ affiliation: a.affiliation, color, radius });
      const { seenBy, ...post } = posted({ kind: a.shape, geometry, style, label }, a.to ?? (walked ? ownerOfLabel(label) : null), a.affiliation !== 'friend');
      return { ...base, ...post, text: `${{ arrow: 'Flèche', line: 'Ligne', circle: 'Cercle', polygon: 'Zone' }[a.shape]}${label ? ` « ${label} »` : ''}${seenBy}`, points, isPath: walked, goal };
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
        ...base, method: 'PATCH', path: `objects/${o.id}`, body: { geometry }, also: copiesOf(state, o).map((x) => ({ path: `objects/${x.id}`, body: { geometry } })), text: `Déplacer ${a.ref} ${o.label}`, from, objectId: o.id,
        points: geometry.type === 'Point' ? [p] : geometry.type === 'LineString' ? geometry.coordinates : geometry.coordinates[0]!, isPath: geometry.type !== 'Point',
      };
      const problem = planProblem(ctx, moved);
      return problem ? refuse(problem) : moved;
    }
    case 'removeMarker': {
      return removal(state, mine(a.ref), `Retirer ${a.ref} ${mine(a.ref).label}`);
    }
    case 'perk': {
      const problem = perkProblem(state, a.perk, now);
      if (problem) refuse(`${PERK_NAME[a.perk]} : ${problem}`);
      const ref = a.place && a.place.ref.trim().toLowerCase() !== 'null' ? a.place : null;
      const onFlag = FLAG_PERKS.includes(a.perk);
      const flag = onFlag && ref ? state.flags.find((f) => f.id === refs.idOf(refIn(ctx, ref.ref))) : undefined;
      if (onFlag && flag?.ownerTeamId !== state.profile.team?.id) refuse(`${PERK_NAME[a.perk]} : donnez comme lieu un drapeau F à nous`);
      // Le satellite voit toute la carte : le serveur veut un point, n'importe lequel.
      const anywhere = a.perk === 'satellite' ? (ctx.limits.areas[0]?.[0] ?? null) : null;
      const p: LonLat = flag?.position ?? anywhere ?? (ref ? resolvePlace(ctx, ref) : refuse(`${PERK_NAME[a.perk]} : lieu manquant`));
      const seen = flag ?? (ref && !ref.distanceM ? state.flags.find((f) => f.id === refs.idOf(refIn(ctx, ref.ref))) : undefined);
      if (perkRuns(state, a.perk, p, onFlag ? flag!.id : null, now)) refuse(`${PERK_NAME[a.perk]} : déjà en cours à cet endroit`);
      const where = seen ? ` sur « ${seen.name} »` : a.perk === 'satellite' ? '' : ` ${ctx.ground?.landmark(p) ?? 'au point choisi'}`;
      return { ...base, path: `perks/${a.perk}/activate`, body: { center: p, ...(flag ? { flagId: flag.id } : {}) }, text: `Perk ${PERK_NAME[a.perk]}${where}`, points: a.perk === 'satellite' ? [] : [p] };
    }
    case 'remember':
      return { ...base, path: null, body: null, text: words(a.text, 300, 'note'), needsClick: false };
    case 'none':
      return { ...base, path: null, body: null, text: '', needsClick: false };
  }
}
