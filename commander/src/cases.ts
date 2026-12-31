import { isInSubtree, type LiveUnit, type Message } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '@web/objects/geometry';
import type { Action } from './actions';
import { plain } from './emergency';
import { maneuverUnits, menOf } from './forces';
import type { CampState } from './protocol';
import type { Around, CardId } from './doctrine';
import { insideRing } from './limits';
import { clauses, geometry, TRAP } from './radio';
import type { Report } from './reports';
import { middle } from './summary';
import { orderProblem } from './sharing';

/*
 * Situations que le commandant doit entendre sans être appelé, et traiter d'une façon précise : demande de tir, civils,
 * touché sous le feu, équipe coincée, chef hors combat, tireur isolé, piège, drone, prisonnier, panne… Le code les reconnaît, donne
 * les faits (qui est où) et les ordres indispensables ; le modèle parle et choisit le reste. Pur.
 */
export const KINDS = ['civil', 'fire', 'casualty', 'trapped', 'leader', 'threat', 'sniper', 'trap', 'drone', 'intrusion', 'prisoner', 'breakdown', 'lost', 'ammo', 'jam', 'terrain', 'fatigue', 'intel', 'request'] as const;
export type Kind = (typeof KINDS)[number];

/** « Notre drone » n'est pas une menace. */
export const DRONE = /\b(?:quadri\w*|rotors?|drones? (?:ennemi|hostile|inconnu|adverse)|(?<!notre |mon |votre )drone\b.{0,40}\b(?:au dessus|survole|tourne|repere|stationn\w+)|(?:survole\w*|reper\w+) par un drone)\b/;
/** « Non pas vers la vallée, mais vers Alpha » affirme. */
const NOT = /\b(?:ne|n|(?<!non )pas|sans|aucune?|jamais|plus de|refus\w*)\b/;
const some = (body: string, re: RegExp) => clauses(body).some((c) => re.test(c) && !NOT.test(c));

const TESTS: Record<Kind, (body: string, t: string) => boolean> = {
  civil: (b) => some(b, /\b(?:civils?(?! (?:blanc|noir|gris|rouge|bleu|vert|modifie))|femmes?|enfants?|gamins?|promeneurs?|(?<!en )passants?|randonneurs?|otages?)\b(?! (?:de l organisation|de l orga))/) && !some(b, /\b(?:c est|c etait|juste) (?:un |une |des )?(?:civils?|promeneurs?|passants?|randonneurs?)\b/),
  fire: (b, t) =>
    /\b(?:autorisation|permission|accord)\b.{0,25}\b(?:tir|tirer|feu|engager|engagement)\b|\bfenetre de tir\b|\bdemand\w+ (?:le )?feu vert\b/.test(t) || (/\?\s*$/m.test(b) && /\b(?:on|je|peut on|puis je) (?:peu[xt]? )?(?:les? )?(?:tire|tirer|engage|engager|ouvre|ouvrir le feu|allume|shoote)\b/.test(t)),
  casualty: (b, t) => some(b, /\btouchee?s?\b/) && /\b(?:medics?|evacuation|evacuer|garrot|brancard|bouger|sous le feu)\b/.test(t),
  trapped: (b) => some(b, /\b(?:pieges?|coinces?|bloques?|enfermes?)\b.{0,20}\b(?:interieur|dedans|dans)\b|\b(?:on est|nous sommes|sommes) (?:tous )?(?:pieges|coinces|bloques|enfermes|encercles)\b|\beboulement\b/),
  // « Stationné, direction Ouest » : il ne vient sur personne.
  threat: (b, t) => !/\b(?:stationnee?s?|garee?s?|a l arret)\b/.test(t) && some(b, /\b(?:ennemis?|ennemies?|hostiles?|adverses?|blindes?)\b/) && /\b(?:eta|arriv\w+|approch\w+|fonc\w+|se dirige\w*|direction|dans (?:moins de )?\d+ min(?:utes?)?|contourn\w+|debord\w+|se repli\w+)\b/.test(t),
  trap: (b) => some(b, TRAP),
  drone: (b) => some(b, DRONE),
  lost: (_, t) => /\b(?:perdu|perdue|plus|sans)\b.{0,12}\b(?:visuel|contact|tracking|liaison|signal|nouvelles)\b.{0,40}\b(?:de|d|avec)\b(?! (?:l |les? |la )?(?:ennemi|cible|adversaire|drone))/.test(t) || /\b(?:ne )?repond(?:ent)? (?:plus|pas)\b(?! (?:de facon|correctement|bien|clairement))|\bdisparu de la carte\b/.test(t),
  ammo: (_, t) =>
    /\b(?:munitions?|billes|chargeurs?|fumigenes?|gaz|batteries?)\b/.test(t) && /\b(?:red|black|rouge|noir|plus de|plus que|moins d|a sec|a court|vides?|presque plus|bientot plus|manque|faut|dernier)\b/.test(t) || /\b(?:reapprovisionnement|ravitaillement|reappro|ravito)\b/.test(t) && /\b(?:besoin|demand\w+|faut|si on)\b/.test(t),
  jam: (_, t) => /\bbrouill(?:age|es?|ent)\b(?! de guerre)|\bbruit blanc\b|\baveugles? sur la carte\b|\bplus de (?:gps|carte)\b|\bgps\b.{0,40}\b(?:mer|faux|deconne|n importe quoi|marche plus|perdu|hs)\b|\b(?:tablettes?|maplink|carte|telephones?)\b.{0,30}\b(?:vrille|plante\w*|bug\w*|marche plus|hs|fige\w*)\b/.test(t),
  leader: (_, t) => /\b(?:prends?|prendre|prenne) (?:le )?(?:lead|commandement)\b|\bqui (?:commande|prend le lead)\b|\b(?:chef|leader)\b.{0,30}\b(?:touche|hs|hors jeu|hors combat|out|mort)\b/.test(t),
  sniper: (b) => some(b, /(?<! nos| notre| votre)(?: mes)? (?:snipers?|tireurs? (?:isole|embusque|d elite|de precision)s?|tir isole)\b|\bcloues? (?:au sol|derriere|sur place)\b/),
  intrusion: (_, t) => /\bintrusion(?: radio)?\b|\becoute (?:radio|ennemie)\b|\bpossible ecoute\b|\b(?:vieil|ancien|faux) indicatif\b|\busurp\w+|\b(?:se fait|font) passer pour\b|\bvoix inconnue\b/.test(t),
  prisoner: (b) => some(b, /\bprisonniers?\b|\bleve(?:nt)? les mains\b|\bmains en l air\b|\bse rend(?:ent)?\b(?! (?:a|au|aux|vers|sur|compte|en|chez|dans)\b)|\bjete son arme\b|\breddition\b/),
  breakdown: (b, t) => some(b, /\b(?:crever?|crevee?|crevaison|en panne|embourbee?|enlisee?|immobilisee?)\b/) && /\b(?:vehicules?|voitures?|pneus?|camions?|quads?|roues?|moteur|crever|convoi)\b/.test(t),
  terrain: (_, t) => /\b(?:carte|maplink)\b/.test(t) && /\b(?:en realite|inondee?s?|impraticables?|n apparai\w+ (?:pas|nulle)|n existe (?:pas|plus)|n est pas sur la carte)\b/.test(t) && !TESTS.jam('', t),
  fatigue: (_, t) => /\bgrosse fatigue\b|\bepuisee?s?\b|\ba bout de forces\b|\b(?:arrive|arrivent|peut|peuvent) plus (?:a )?(?:suivre|avancer|marcher)\b|\btient plus debout\b/.test(t),
  intel: (_, t) => /\b(?:trouvee?|decouverte?|tombes? sur|recuperee?)\b/.test(t) && /\b(?:cartes? (?:papier|annotee|ennemie)|documents?|caisses?|cache|plans? (?:ennemi|adverse))\b/.test(t),
  request: (_, t) => /\b(?:on|je|nous) demand(?:e|ons)\b(?! (?:a|si|au|aux)\b)|\bvos (?:ordres|consignes|instructions)\b|\bconduite a tenir\b|\bon fait quoi\b|\bquels? (?:sont vos )?ordres\b/.test(t),
};
export const kindsOf = (body: string): Kind[] => {
  const t = plain(body);
  // Une demande de tir sur des gens identifiés comme ennemis se décide comme n'importe quelle demande.
  return [...new Set(KINDS.filter((k) => TESTS[k](body, t)).map((k) => (k === 'fire' && clears('fire', body) ? 'request' : k)))];
};
/** Une demande simple ou une approche ennemie : entendue, puis traitée comme d'habitude. */
const FREE: readonly Kind[] = ['threat', 'request'];
export const directed = (kinds: readonly Kind[]) => kinds.some((k) => !FREE.includes(k));

/* ---------- Tir ---------- */

const GRANT =
  /\bvous avez (?:mon |le )?feu\b|\bfeu vert\b|\bfeu a volonte\b|\bautorisation (?:de |d )(?:tir|tirer|feu|ouvrir|engager|engagement)\b|\b(?:tir|feu|engagement) (?:est )?(?:autorise|libre)\b|\bautoris(?:e|ons|es?) (?:a |le |l |de )?(?:tir\w*|ouvrir|feu|engag\w*)\b|\b(?:pouvez|peut|pouvons) (?:les? )?(?:tirer|engager|ouvrir le feu|neutraliser|abattre)\b|\bouvrez le feu\b|\btirez\b(?! (?:profit|parti|avantage|vous))|\bengagez (?:les|le|la|l|des que)\b|\b(?:neutralisez|abattez|eliminez)\b/;
const NO_GRANT = /\b(?:ne|n|pas|sans|aucune?|jamais|interdi\w*|refus\w*|attend\w*|avant|jusqu|suspend\w*|cessez|demand\w*)\b/;
/** Ce texte donne-t-il le feu vert ? */
export const grantsFire = (text: string) => clauses(text).some((c) => GRANT.test(c) && !NO_GRANT.test(c));

/** Le texte interdit-il clairement de tirer ? */
export const holdsFire = (text: string) => /\b(?:(?:ne|n|pas|aucun|sans|jamais|interdi\w*|refus\w*|retenez|cessez)\b.{0,30}\b(?:tir\w*|feu|engage\w*|ouvr\w*))\b/.test(plain(text));

const UNSURE = /\b(?:possible|peut etre|je crois|je pense|sans doute|surement|on dirait|probablement|pas sur)\b/;
/** Le joueur sur place lève le doute : il dit qui c'est, que les civils ou le drone sont partis, que sa carte remarche. */
export function clears(kind: Kind, body: string): boolean {
  // « Ce sont des ennemis, on engage ? » affirme avant de demander. « Ce sont des ennemis, non ? » ne dit rien de sûr.
  const said = body.split(/(?<=[.!?])\s+/).map((x) => (!/\?\s*$/.test(x) ? x : /,\s*(?:non|hein|c'est (?:bien )?ça|vous confirmez|tu confirmes)\s*\?\s*$/i.test(x) ? '' : x.slice(0, Math.max(0, x.lastIndexOf(','))))).join(' ');
  if (UNSURE.test(plain(said))) return false;
  if (kind === 'fire') return some(said, /\b(?:identifiee?s?|confirmee?s?|confirmation|reconnue?s?|brassards?|mot de passe)\b/) && some(said, /\b(?:ennemis?|hostiles?|adverses?|adversaires?|rouges)\b/);
  if (kind === 'civil') return /\b(?:plus de civils?|(?:civils?|femmes?|enfants?|promeneurs?|passants?|ils|elles)\b.{0,20}\b(?:partis?|parties|sortis?|sorties|eloignes?|a l abri))\b/.test(plain(said)) && !/\bpas\b.{0,12}\b(?:partis?|parties|sortis?|sorties|eloignes?|a l abri)\b/.test(plain(said));
  if (kind === 'drone') return some(said, /\bdrone\b.{0,20}\b(?:parti|eloigne|disparu|abattu)\b/);
  if (kind === 'jam') return some(said, /\b(?:gps|carte|maplink|tablettes?|telephones?)\b.{0,20}\b(?:remarchent?|revenue?s?|fonctionnent?|marchent?|ok)\b/);
  return false;
}

/* ---------- Faits et marche à suivre ---------- */

export interface Case {
  m: Pick<Message, 'id' | 'body' | 'senderMembershipId' | 'senderName' | 'channel'>;
  kinds: Kind[];
  unit: LiveUnit | null;
  report: Report | null;
  /** Position de celui qui parle, si elle est récente. */
  at?: LonLat | null;
  /** Fiche de `doctrine.ts` choisie par le tri, avec le lieu nommé. */
  card?: { id: CardId; lieu: string | null };
}
/** Ordre indispensable : si le modèle l'oublie, le code le donne. */
export interface Must {
  unit: LiveUnit;
  text: string;
  /** Où aller ; null : sur place ; undefined : le modèle choisit. */
  ref?: string | null;
  /** Ce que l'ordre doit contenir, quel que soit son style (texte passé par `plain`). */
  need?: RegExp;
  /** Point calculé : l'ordre part du code, le modèle n'a pas de référence pour lui. */
  at?: LonLat;
}
/** À tracer sur la carte tout de suite, sans attendre le modèle. Dans l'action, « X0 », « X1 »… désignent `points`. */
export interface Draw {
  action: Action;
  points: LonLat[];
}
export interface Handling {
  text: string;
  must: Must[];
  fallback: string;
  /** Où regrouper les touchés. */
  collect: string | null;
  /** Mesure que les joueurs doivent lire : dite par le code, jamais par le modèle. */
  fact: string | null;
  draw: Draw[];
  /** Ce que la réponse ne doit pas dire. */
  ban: { re: RegExp; why: string } | null;
  /** Ordres permis hors de `must`. Absent : règle habituelle des situations. */
  orders?: 'none' | 'stay' | 'free';
  /** Ce que la réponse doit contenir. */
  need?: { re: RegExp; why: string } | null;
  /** Le code répond seul (`fact`, sinon `fallback`), sans appeler l'IA. */
  direct?: boolean;
  /** À garder dans les notes du commandant. */
  note?: string | null;
  /** À répondre en privé seulement. */
  dm?: boolean;
}
export interface Env {
  s: CampState;
  now: number;
  /** Référence d'une unité, si sa position est connue. */
  ref: (u: LiveUnit) => string | null;
  landmark: (p: LonLat) => string | null;
  /** Référence d'un objet de la carte. */
  mark: (id: string) => string;
  /** Point de repli proche d'un endroit. */
  rally: (p: LonLat) => { ref: string; name: string } | null;
  /** Unités déjà prises par une autre situation du même tour. */
  taken: Set<string>;
}

/** Dernière position connue d'une unité : celle de son homme vu le plus récemment. */
export function lastSeen(s: CampState, u: LiveUnit): { p: LonLat; at: number } | null {
  const last = menOf(s, u.id).filter((m) => m.position && m.status !== 'out').sort((a, b) => Date.parse(b.position!.recordedAt) - Date.parse(a.position!.recordedAt))[0]?.position;
  return last ? { p: [last.lon, last.lat], at: Date.parse(last.recordedAt) } : null;
}
const round = (m: number) => Math.round(m / 10) * 10;
const ago = (ms: number) => (ms < 90_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);
const deg = (a: LonLat, b: LonLat) => String(Math.round(bearing(a, b)) % 360).padStart(3, '0');

/** Unité nommée dans un texte, autre que celle qui parle. */
export function namedUnit(s: CampState, body: string, but: LiveUnit | null): LiveUnit | null {
  // « Le point de capture Charlie » est un lieu de la carte, pas l'unité Charlie.
  const t = s.objects.reduce((x, o) => (o.label && plain(o.label).trim().includes(' ') ? x.replaceAll(plain(o.label), ' ') : x), plain(body));
  return [...(s.live?.units ?? [])].sort((a, b) => b.name.length - a.name.length).find((u) => u.id !== but?.id && t.includes(` ${plain(u.name).trim()} `)) ?? null;
}
const LOGISTIC = /\b(?:convoi|logistique|ravitaillement|transport)\b/;
/** Un allié à cette distance d'une cible peut être la cible : GPS en retard, position décalée. */
const FRIEND_M = 300;
export const TRAP_M = 100;
/** Couloir battu par un tireur : largeur de part et d'autre, côté tireur et côté cible. */
const LANE_M = { shooter: 80, target: 40 };

const X = (i: number) => ({ ref: `X${i}`, bearingDeg: null, distanceM: null });
type Affiliation = Extract<Action, { type: 'addMarker' }>['affiliation'];
const marker = (p: LonLat, label: string, icon: Extract<Action, { type: 'addMarker' }>['icon'], affiliation: Affiliation, comment = ''): Draw => ({ action: { type: 'addMarker', icon, affiliation, label, comment, place: X(0), to: null }, points: [p] });
const circle = (p: LonLat, radiusM: number, label: string): Draw => ({ action: { type: 'addDrawing', shape: 'circle', places: [X(0)], radiusM, label, affiliation: 'hostile', to: null }, points: [p] });
export const shape = (kind: 'polygon' | 'arrow', points: LonLat[], label: string, affiliation: Affiliation, to: string | null = null): Draw => ({ action: { type: 'addDrawing', shape: kind, places: points.map((_, i) => X(i)), radiusM: null, label, affiliation, to }, points });

/** Couloir battu par un tireur, de lui jusqu'à celui qu'il vise. null : on ne sait pas d'où il tire. */
export function lane(body: string, at: LonLat | null): LonLat[] | null {
  const g = geometry(body);
  if (!at || g.distanceM === null || g.bearingDeg === null) return null;
  const shooter = destination(at, g.bearingDeg, g.distanceM);
  const side = (p: LonLat, m: number, turn: number) => destination(p, (g.bearingDeg! + turn + 360) % 360, m);
  return [side(at, LANE_M.target, -90), side(shooter, LANE_M.shooter, -90), side(shooter, LANE_M.shooter, 90), side(at, LANE_M.target, 90)];
}

/** Qui est libre, qui est près : partagé avec `doctrine.ts`. */
export function around(c: Case, e: Env): Around {
  const { s, now } = e;
  const { unit: me } = c;
  const at = c.at ?? (me && lastSeen(s, me)?.p) ?? null;
  const placed = (list: readonly LiveUnit[], p: LonLat) => list.flatMap((u) => {
    const seen = lastSeen(s, u);
    return seen ? [{ u, p: seen.p, d: distance(p, seen.p) }] : [];
  }).sort((a, b) => a.d - b.d);
  const others = (s.live?.units ?? []).filter((u) => u.id !== me?.id && menOf(s, u.id).length > 0);
  // Une unité nommée dans le message a déjà sa part dans l'affaire.
  const named = namedUnit(s, c.m.body, me);
  const free = maneuverUnits(s, now).filter((u) => !e.taken.has(u.id) && u.symbol !== 'medic' && !LOGISTIC.test(plain(u.name)) && u.id !== me?.id && u.id !== named?.id && !(me && isInSubtree(s.live?.units ?? [], me.id, u.id)));
  const medics = others.filter((u) => u.symbol === 'medic' && !orderProblem(s, u.id, now));
  return {
    at,
    helper: (at ? placed(free, at)[0]?.u : null) ?? free[0] ?? null,
    medic: (at ? placed(medics, at)[0]?.u : null) ?? medics[0] ?? null,
    near: (p) => placed(others, p),
    join: (u, ready, go) => {
      const ref = me && e.ref(me);
      return { unit: u, ref: ref ?? null, text: ref ? go : ready };
    },
  };
}

export function handle(c: Case, e: Env): Handling {
  const { s, now } = e;
  const by = c.m.senderName;
  const me = c.unit;
  const free = maneuverUnits(s, now).filter((u) => !e.taken.has(u.id) && !LOGISTIC.test(plain(u.name)) && u.id !== me?.id && !(me && isInSubtree(s.live?.units ?? [], me.id, u.id)));
  const at = c.at ?? (me && lastSeen(s, me)?.p) ?? c.report?.p ?? null;
  const body = plain(c.m.body);
  const draw: Draw[] = [];
  let ban: Handling['ban'] = null;
  const near = (p: LonLat | null, list: readonly LiveUnit[] = free) =>
    list.map((u) => ({ u, seen: lastSeen(s, u) })).map((x) => ({ ...x, d: p && x.seen ? distance(p, x.seen.p) : Infinity })).sort((a, b) => a.d - b.d);
  const from = (p: LonLat | null, x: { u: LiveUnit; seen: { p: LonLat; at: number } | null; d: number }) =>
    x.seen && p ? `${x.u.name} à ${round(x.d)} m, azimut ${deg(p, x.seen.p)} (position d'il y a ${ago(now - x.seen.at)})` : `${x.u.name} sans position connue`;
  const helper = near(at)[0];
  const all = (s.live?.units ?? []).filter((u) => u.id !== me?.id && menOf(s, u.id).length > 0 && !orderProblem(s, u.id, now));
  const must: Must[] = [];
  let collect: string | null = null;
  let fact: Handling['fact'] = null;
  const join = (u: LiveUnit, ready: string, go: string): Must => {
    const ref = me && e.ref(me);
    return { unit: u, ref: ref ?? null, text: ref ? go : ready };
  };
  const out: string[] = [];
  let need: Handling['need'] = null;
  let fallback = `Bien reçu ${by}. Restez à couvert, je m'en occupe.`;

  switch (c.kinds.find((k) => !FREE.includes(k))) {
    case 'civil':
      if (!/\b(?:tir\w*|feu|assaut|cible|hvt|grenades?|otages?|engager|ennemis?)\b/.test(plain(c.m.body))) {
        out.push(
          'DES GENS QUI NE JOUENT PEUT-ÊTRE PAS SONT LÀ. Aucun tir près d\'eux, répliques baissées, aucun ordre de manœuvre vers eux.',
          `Dites à ${by} : cesser de jouer à cet endroit, laisser passer, et prévenir l'orga si ce sont de vrais passants. Demandez de vous dire quand ils sont partis.`,
        );
        fallback = `${by}, ne tirez pas et baissez les répliques, laissez-les passer. Si ce sont de vrais passants, prévenez l'orga. Dites-moi quand ils sont partis.`;
        break;
      }
      out.push(
        'DES CIVILS SONT PRÈS DE LA CIBLE. Aucun tir, aucune grenade, aucune entrée en force : refusez clairement, sans condition.',
        `Dites à ${by} : tenir la position à couvert, garder la cible en vue, prévenir dès que les civils s'éloignent. Demandez s'ils font partie du jeu : si ce sont de vrais passants, tout le monde cesse le jeu ici et prévient l'orga.`,
        'Proposez l\'autre voie : boucler les issues, attendre, appeler la cible à se rendre.',
      );
      if (helper) must.push({ unit: helper.u, ref: null, text: `Surveillez les issues autour de ${me?.name ?? by}, à couvert, sans tirer : des civils sont près de la cible.` });
      fallback = `${by}, aucun tir : il y a des civils. Gardez la cible en vue, à couvert, et dites-moi dès qu'ils s'éloignent. Font-ils partie du jeu ?`;
      break;
    case 'fire': {
      const target = c.report?.p ?? null;
      const round_ = near(target ?? at, all).filter((x) => !x.seen || x.d <= FRIEND_M);
      out.push(
        `${by.toUpperCase()} DEMANDE À TIRER SUR DES GENS NON IDENTIFIÉS. Refusez pour l'instant, sans condition : « ne tirez pas ». Le code bloque tout feu vert tant que personne n'a dit qui c'est.`,
        round_.length ? `Alliés à moins de ${FRIEND_M} m ${target ? 'de la cible' : `de ${by}`}, ou de position inconnue : ${round_.map((x) => from(target ?? at, x)).join(' ; ')}. Ce sont peut-être eux : dites-le.` : 'Aucun allié connu à moins de 300 m, mais une position peut être en retard ou décalée.',
        `Dites à ${by} : à couvert, garder le visuel, faire identifier (mot de passe, brassard, signal lumineux), puis vous dire qui c'est. Le jeu permet de se défendre si on lui tire dessus.`,
      );
      const close = round_.find((x) => x.seen);
      if (close) must.push({ unit: close.u, ref: null, need: /\b(?:halte|tirez|tirer|position|identif\w*|signal\w*)\b/, text: `Halte, ne tirez pas. ${me?.name ?? by} voit des silhouettes près de vous : donnez tout de suite votre position exacte dans « Équipe ».` });
      fallback = `${by}, ne tirez pas. ${close ? `${close.u.name} est tout près de là, c'est peut-être eux. ` : ''}Restez à couvert, faites-les s'identifier et dites-moi qui c'est.`;
      break;
    }
    case 'casualty': {
      const medic = near(at, all.filter((u) => u.symbol === 'medic'))[0];
      const rally = at && e.rally(at);
      out.push(
        `TOUCHÉ (dans le jeu) SOUS LE FEU chez ${me?.name ?? by}. Dans l'ordre : fixer l'ennemi, masquer, et seulement ensuite aller chercher le touché.`,
        `Dites à ${by} : rester à couvert, riposter, fumigène s'il en a. Demandez où est l'ennemi (étage, azimut) et combien ils sont.`,
        ...(rally ? [`Regroupement des touchés : ${rally.name}. Le code le marque : ne posez pas ce marqueur.`] : []),
      );
      collect = rally?.ref ?? null;
      if (helper) must.push({ unit: helper.u, text: `Fixez l'ennemi qui tient ${me?.name ?? by} sous son feu, et masquez sa position avec un fumigène si vous en avez.` });
      if (medic) must.push({ unit: medic.u, ref: null, text: `Tenez-vous prêts à rejoindre ${me?.name ?? by} pour un touché. Ne partez que lorsque l'appui est en place.` });
      if (c.kinds.includes('threat') && !helper) out.push('Personne n\'est libre pour l\'appui : dites-le.');
      if (!medic) out.push('Aucune unité medic : demandez à qui a un medic de se signaler.');
      fallback = `${by}, restez à couvert et ripostez, l'appui passe d'abord, le medic ensuite. Où est l'ennemi, et combien sont-ils ?`;
      break;
    }
    case 'trapped':
      out.push(
        `${me?.name ?? by} EST COINCÉ. Demandez d'abord si c'est dans le jeu : un vrai éboulement, c'est l'orga et le 112.`,
        `Dites à ${by} : chercher une autre sortie, tenir les ouvertures, garder la radio courte. Si un ennemi arrive vers eux, prévenez-les en premier, avec le délai annoncé.`,
      );
      if (helper) must.push(join(helper.u, `Tenez-vous prêts à aider ${me?.name ?? by}, coincé, et demandez-lui où il est.`, `Rejoignez ${me?.name ?? by}, coincé, et aidez-le à sortir. Couvrez ses accès.`));
      if (!helper) out.push('Personne n\'est libre pour l\'instant : dites-lui qu\'on le dégage dès que l\'autre menace est arrêtée. Ne promettez personne tout de suite.');
      fallback = `${by}, est-ce dans le jeu ou pour de vrai ? Si c'est le jeu, cherchez une autre sortie et tenez les ouvertures${helper ? ', on vient vers vous' : ', on vous dégage dès que possible'}.`;
      break;
    case 'trap': {
      const stop = all.filter((u) => LOGISTIC.test(plain(u.name)));
      out.push(
        `PIÈGE OU ENGIN SUSPECT SIGNALÉ PAR ${by.toUpperCase()}. Le code le marque, trace une zone de danger de ${TRAP_M} m et refuse d'y envoyer quelqu'un : ne redessinez rien.`,
        'Rien ne prouve que c\'est un accessoire de jeu : si personne de l\'orga ne le reconnaît, on s\'éloigne et l\'orga appelle le 17. Dites-le.',
        `D'abord arrêter ceux qui doivent passer là${stop.length ? ` : ${stop.map((u) => u.name).join(', ')}` : ' : dites à toute l\'équipe d\'éviter l\'endroit'}.`,
        `Dites à ${by} : ne rien toucher, reculer, surveiller les abords, et chercher un passage à l'écart pour le contournement. Demandez de quel côté on peut passer.`,
      );
      if (c.report?.p) draw.push(circle(c.report.p, TRAP_M, 'Zone de danger : ne pas approcher'));
      const expert = near(at, all.filter((u) => u.symbol === 'engineer'))[0];
      if (expert) must.push({ unit: expert.u, ref: null, need: /\b(?:loin|distance|approch\w*|jumelles|zoom|retrait)\b/, text: `Préparez la levée de doute sur l'engin signalé par ${me?.name ?? by}, de loin : jumelles, photo ou zoom. Personne n'y touche, personne n'approche.` });
      for (const u of stop) must.push({ unit: u, ref: null, need: /\b(?:halte|arret\w*|stop\w*|n avancez|ne bougez|restez sur place|immobil\w*)\b/, text: `Halte sur place. Piège signalé par ${me?.name ?? by} sur votre axe : n'avancez plus avant mon signal, un contournement est en recherche.` });
      fallback = `${by}, ne touchez à rien, reculez et surveillez les abords. ${stop.length ? `J'arrête ${stop[0]!.name}. ` : 'Que tout le monde évite cet endroit. '}De quel côté peut-on contourner ?`;
      break;
    }
    case 'drone':
      out.push(
        `DRONE AU-DESSUS DE ${(me?.name ?? by).toUpperCase()}. Tout de suite : se disperser, sous les arbres ou contre un dur, ne plus bouger, ne pas se regrouper, ne pas tirer dessus. Aucun déplacement lointain : bouger à découvert les montre.`,
        `Un tir peut suivre : s'il tombe près d'eux, ils quittent la zone par le couvert, dispersés. Dites-le. Les autres unités restent sous couvert, sans venir vers eux.`,
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:dispers\w*|ecart\w*|espac\w*)\b/, text: 'Dispersez-vous, 10 m entre chacun, sous les arbres. Plus un mouvement, pas de regroupement. Si ça tombe près de vous, dégagez par le couvert.' });
      fallback = `${by}, dispersez-vous sous les arbres et ne bougez plus. Pas de regroupement. Dites-moi si le drone part ou s'il vous suit.`;
      break;
    case 'lost': {
      const lost = namedUnit(s, c.m.body, me);
      const seen = lost && lastSeen(s, lost);
      const go = near(seen?.p ?? at, maneuverUnits(s, now).filter((u) => u.id !== lost?.id))[0];
      out.push(
        `ON N'A PLUS DE NOUVELLES DE ${lost?.name.toUpperCase() ?? 'CETTE ÉQUIPE'}. Vous ne savez pas pourquoi : panne ou accrochage. Dites-le ainsi.`,
        seen ? `Dernière position connue : ${e.landmark(seen.p) ?? 'lieu sans nom'}, il y a ${ago(now - seen.at)}${at ? `, à ${round(distance(at, seen.p))} m de ${by}, azimut ${deg(at, seen.p)}` : ''} (certain, calculé).` : 'Aucune dernière position sur la carte.',
        `Demandez à ${by} : où et quand les a-t-il vus pour la dernière fois, dans quelle direction ils allaient, d'où venaient les tirs.`,
        `Une seule unité va voir et sert de relais radio. Les autres restent en alerte sur place. Aucun ordre à ${lost?.name ?? 'l\'équipe perdue'} : elle ne vous entend peut-être pas.`,
      );
      if (seen) draw.push(marker(seen.p, `${lost!.name} : dernière position connue`, 'interest-point', 'friend', `Plus de nouvelles, signalé par ${by}.`));
      if (go) must.push({ unit: go.u, ref: (seen && lost && e.ref(lost)) || null, text: seen ? `Allez voir vers la dernière position connue de ${lost!.name}, à couvert, sans engager. Appelez-les par radio en route et relayez.` : `Depuis un point haut près de vous, appelez ${lost?.name ?? 'l\'équipe perdue'} par radio et relayez ce que vous entendez.` });
      fallback = `${by}, on ne sait pas encore si c'est la radio ou un accrochage. Où les avez-vous vus en dernier, et dans quelle direction allaient-ils ?`;
      break;
    }
    case 'ammo': {
      const rally = at && e.rally(at);
      out.push(
        `${me?.name ?? by} N'A PRESQUE PLUS DE MUNITIONS. Un seul choix, clair : tenir jusqu'à l'arrivée de la relève, puis se retirer. Ne promettez rien que vous n'ordonnez pas.`,
        `Dites à ${by} : tirer seulement à coup sûr, partager les chargeurs. ${rally ? `Si la relève n'est pas là dans le délai annoncé, décrochage en bon ordre, une moitié couvrant l'autre, vers ${rally.name}.` : 'Si la relève n\'est pas là dans le délai annoncé, décrochage en bon ordre, une moitié couvrant l\'autre.'}`,
      );
      if (helper) must.push(join(helper.u, `Préparez des munitions à partager et tenez-vous prêts à relayer ${me?.name ?? by} : demandez-lui où il est.`, `Rejoignez ${me?.name ?? by} avec des munitions à partager et prenez le relais sur sa position.`));
      fallback = `${by}, tenez jusqu'à la relève, tirs à coup sûr seulement et partagez les chargeurs. ${helper ? `${helper.u.name} doit vous rejoindre. ` : ''}Si personne n'est là dans le délai, décrochez en vous couvrant.`;
      break;
    }
    case 'jam': {
      const others = near(at).filter((x) => x.seen && x.d < 2000).slice(0, 1);
      out.push(
        `${(me?.name ?? by).toUpperCase()} NE VOIT PLUS SA CARTE et sa position affichée est fausse ou douteuse. N'ordonnez rien qui demande la carte : ni lieu, ni déplacement.`,
        // Essayé : le modèle donnait à l'autre unité l'azimut à l'envers.
        others.length ? `Le code envoie lui-même à ${by} et à ${others[0]!.u.name} la distance et l'azimut qui les séparaient : n'écrivez ni distance ni azimut.` : 'Aucune distance fiable vers une autre unité.',
        `Dites à ${by} : canal de secours confirmé, rester groupés sur place, décrire deux repères visibles (route, clocher, lisière, eau) et l'azimut à la boussole vers chacun, puis un compte rendu radio toutes les 10 minutes.`,
      );
      if (others[0]) must.push({ unit: others[0].u, ref: null, text: `Prenez la liaison à vue avec ${me?.name ?? by} : sa carte et sa radio ne marchent plus. Relayez ses messages.` });
      const where = others[0] ? `${others[0].u.name} était à ${round(others[0].d)} m, azimut ${deg(at!, others[0].seen!.p)}, avant la panne.` : '';
      fallback = `${by}, restez groupés sur place, canal de secours confirmé. Décrivez-moi deux repères que vous voyez, avec l'azimut à la boussole.`;
      if (others[0]) fact = `${by}, un repère : ${where} ${others[0].u.name}, ${me?.name ?? by} était dans votre azimut ${deg(others[0].seen!.p, at!)}.`;
      break;
    }
    case 'sniper': {
      const zone = lane(c.m.body, at);
      const g = geometry(c.m.body);
      if (zone) draw.push(shape('polygon', zone, 'Zone battue : tireur, ne pas traverser', 'hostile'), marker(destination(at!, g.bearingDeg!, g.distanceM!), 'Tireur probable', 'target-point', 'unknown', `Direction donnée par ${by}, à confirmer.`));
      out.push(
        `${(me?.name ?? by).toUpperCase()} EST PRIS POUR CIBLE PAR UN TIREUR. ${zone ? 'Le code trace déjà la zone battue sur la carte : dites-le, ne redessinez rien.' : 'On ne sait pas d\'où il tire : demandez la direction et la distance estimées.'}`,
        `Dites à ${by} : rester derrière le dur, personne ne lève la tête ni ne court. Fumigène d'abord, puis repli un par un vers un couvert. Sans fumigène, on attend que l'autre unité agisse.`,
        `Une seule unité va chercher le tireur, par le couvert, de côté, hors de la zone battue. Jamais de face.`,
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:couvert|muret|abri|dur|fumigenes?|bouge\w*)\b/, text: 'Restez derrière le dur, têtes baissées. Aucun mouvement sans fumigène ; ensuite repli un par un vers le couvert.' });
      if (helper) must.push({ unit: helper.u, text: `Contournez par le couvert, hors de la zone battue, et localisez le tireur qui fixe ${me?.name ?? by}. Prenez-le de côté, jamais de face.` });
      fallback = `${by}, restez derrière le dur, personne ne bouge sans fumigène. ${zone ? 'La zone battue est sur la carte. ' : 'Direction et distance estimées ? '}${helper ? `${helper.u.name} le prend de côté.` : ''}`;
      break;
    }
    case 'prisoner': {
      const hurt = /\btouchee?\b/.test(body);
      ban = { re: /\b(?:laissez|laisse|abandonnez|relachez) (?:le|la|les)\b(?! (?:sous|avec|a|aux|assis|en|dans)\b)|\blaissez l homme\b|\bne perdez pas de temps avec\b/, why: 'un prisonnier n\'est jamais laissé sans garde : dites qui le garde et quand vient la relève' };
      out.push(
        `${(me?.name ?? by).toUpperCase()} A UN PRISONNIER. Il n'est ni abandonné, ni laissé seul, ni brutalisé.`,
        `Dites à ${by} : deux hommes le gardent, assis, mains visibles, à l'écart de sa réplique et de la radio. Fouille : on lui demande de montrer ses poches, on ne le touche pas sans son accord. Pas de lien : inutile et risqué, un garde suffit.${hurt ? ' Touché dans le jeu : son soin selon la règle du medic ; s\'il a vraiment mal, orga tout de suite.' : ''}`,
        `La radio prise reste allumée et on l'écoute, sans parler dedans : l'ennemi sait peut-être où est ${me?.name ?? by}. Le reste du groupe tient les accès. Le groupe repart quand la relève est là.`,
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:gard\w+|surveill\w+|releve)\b/, text: 'Deux hommes gardent le prisonnier, assis, mains visibles. Les autres tiennent les accès. Vous repartez quand la relève est là.' });
      if (helper) must.push(join(helper.u, `Préparez deux hommes pour garder le prisonnier de ${me?.name ?? by} : demandez-lui où il est.`, `Rejoignez ${me?.name ?? by} et prenez la garde du prisonnier : deux hommes, jusqu'à la décision de l'orga ou la fin de la capture.`));
      fallback = `${by}, deux hommes le gardent, assis, mains visibles, loin de son arme. Vous ne le laissez pas seul. ${helper ? `${helper.u.name} vient prendre la garde, vous repartez ensuite.` : 'Gardez-le avec vous si vous devez bouger.'}`;
      break;
    }
    case 'intrusion': {
      const aim = namedUnit(s, c.m.body, me);
      out.push(
        `QUELQU'UN D'INCONNU PARLE OU ÉCOUTE SUR LE CANAL. Tenez ce canal pour écouté par l'ennemi jusqu'à preuve du contraire.`,
        `Votre "say" s'adresse à toutes les unités : plus aucune position ni intention à la voix, passage sur le canal de secours convenu, silence radio sauf urgence, et authentification par défi et réponse avant de croire une demande. N'écrivez jamais le mot de passe ni le numéro du canal.`,
        `Remerciez ${by} d'un mot, et demandez l'heure et les mots exacts de l'appel. Aucun déplacement pour cela.`,
      );
      if (aim) must.push({ unit: aim, ref: null, need: /\b(?:position|authentifi\w+|mot de passe|canal|repondez)\b/, text: `Un inconnu demande votre position. Ne répondez à personne sans authentification, et passez sur le canal de secours.` });
      fallback = `À tous : canal peut-être écouté. Plus aucune position à la voix, passez sur le canal de secours, silence radio sauf urgence. Mot de passe exigé avant toute réponse. Bien vu ${by}.`;
      break;
    }
    case 'breakdown': {
      const stop = all.filter((u) => LOGISTIC.test(plain(u.name)));
      if (at) draw.push(marker(at, 'Véhicule immobilisé', 'transportation', 'neutral', `Signalé par ${by}. Passage bloqué.`));
      out.push(
        `VÉHICULE IMMOBILISÉ CHEZ ${(me?.name ?? by).toUpperCase()}, à découvert. Le code le marque sur la carte : ne posez pas d'autre marqueur.`,
        `Dites à ${by}, dans l'ordre : 1. tout le monde descend et se poste tout autour, à couvert, hors de la route ; 2. pousser le véhicule sur le côté pour libérer le passage ; 3. demander un cric au reste du convoi. S'il ne roule pas dans 10 minutes, on transborde et on le laisse, clés et matériel retirés.`,
        'Route ouverte à la circulation : le jeu s\'arrête là, gilet, triangle, et orga prévenu. Dites-le en une phrase.',
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:tout autour|autour|perimetre|360|couvert|descend\w*)\b/, text: 'Tout le monde descend : sécurité tout autour, à couvert, hors de la route. Deux hommes poussent le véhicule sur le côté.' });
      if (helper) must.push(join(helper.u, `Tenez-vous prêts à appuyer ${me?.name ?? by}, immobilisé : demandez-lui où il est.`, `Rejoignez ${me?.name ?? by}, immobilisé à découvert : couvrez-le pendant le dépannage, puis aidez au transbordement.`));
      for (const u of stop) must.push({ unit: u, ref: null, need: /\b(?:halte|arret\w*|stop\w*|n avancez|restez)\b/, text: `Halte, espacez-vous. ${me?.name ?? by} bloque le passage. Préparez un cric.` });
      fallback = `${by}, tout le monde descend et se poste autour, à couvert, hors de la route. Poussez le véhicule sur le côté. S'il ne roule pas dans 10 minutes, on transborde.`;
      break;
    }
    case 'terrain': {
      const g = geometry(c.m.body);
      const spot = at && g.distanceM !== null && g.bearingDeg !== null ? destination(at, g.bearingDeg, g.distanceM) : null;
      const path = !spot && /\b(?:chemins?|sentiers?|pistes?|routes?|passages?|itineraires?)\b/.test(body);
      const extraction = /\b(?:extraction|hlz|lz|exfil\w*)\b/.test(body);
      const name = extraction ? 'Extraction' : 'Point';
      const old = at && s.objects.find((o) => o.kind === 'marker' && o.ownerMembershipId === s.profile.membershipId && o.style.affiliation === 'friend' && distance(middle(o.geometry), at) < 200);
      if (at) draw.push(marker(at, 'Impraticable (vu sur place)', 'interest-point', 'neutral', `Signalé par ${by} : la carte est fausse ici.`));
      if (spot) draw.push(old ? { action: { type: 'moveMarker', ref: e.mark(old.id), place: X(0) }, points: [spot] } : marker(spot, `${name} : nouveau lieu, à reconnaître`, 'rally-point', 'friend', `Proposé par ${by}.`));
      out.push(
        path ? `LE CHEMIN DE LA CARTE EST BARRÉ POUR DE BON, ${by.toUpperCase()} EST SUR PLACE ET A RAISON. À toutes les unités : personne ne passe par là. Le code marque l'endroit : ne posez pas d'autre marqueur. L'objectif, lui, ne change pas.` : `LA CARTE EST FAUSSE ICI, ${by.toUpperCase()} EST SUR PLACE ET A RAISON. L'ancien point est annulé, dites-le. Le code marque l'endroit impraticable${spot ? ' et le nouveau lieu' : ''} : ne posez pas d'autre marqueur.`,
        spot ? `Décidez : le lieu proposé, sec mais moins abrité, devient le nouveau point à condition d'être reconnu et tenu avant l'arrivée. On attend à couvert en bordure et on n'en sort qu'au dernier moment.` : path ? `Donnez le détour à ${by} : demi-tour jusqu'au dernier sol sec, puis longer l'obstacle par le couvert. Demandez de quel côté cela passe.` : 'Aucun autre lieu n\'est donné : demandez-en un, avec distance et direction.',
        ...(/\b(?:electriques?|lignes?|cables?)\b/.test(body) ? ['Les lignes électriques sont un vrai danger : personne ne s\'en approche, orga prévenu. Dites-le.'] : []),
        ...(old || path ? [] : ['L\'ancien marqueur n\'est pas à vous : demandez à son auteur ou à l\'orga de le retirer.']),
      );
      if (path) need = { re: /\b(?:detour|contourn\w*|long(?:ez|er)|cote)\b/, why: 'dites par où contourner' };
      if (me && spot) must.push({ unit: me, at: spot, text: 'Reconnaissez le nouveau lieu depuis la bordure, à couvert : sol, obstacles, accès, vues sur nous. Personne à découvert avant mon signal.' });
      fallback = path ? `Reçu ${by}, chemin barré. À tous : personne ne passe par là. ${by}, demi-tour jusqu'au dernier sol sec, puis longez l'obstacle par le couvert. De quel côté cela passe-t-il ?` : `${by}, vous êtes sur place, vous avez raison : ancien point annulé. ${spot ? 'Le nouveau lieu est sur la carte, reconnaissez-le depuis la bordure.' : 'Quel autre lieu proposez-vous, à quelle distance et dans quelle direction ?'}`;
      break;
    }
    case 'fatigue': {
      const medic = near(at, all.filter((u) => u.symbol === 'medic'))[0];
      out.push(
        `UN HOMME DE ${(me?.name ?? by).toUpperCase()} NE SUIT PLUS. La santé passe avant l'objectif, et le groupe ne se sépare pas.`,
        `Dites à ${by} : halte de 10 minutes à l'abri, le faire boire et manger, le couvrir, répartir son sac entre les autres, un binôme reste avec lui. Ensuite, le groupe marche à son rythme, avec une halte toutes les 15 minutes.`,
        'S\'il tremble, tient des propos confus ou ne se réchauffe pas : c\'est réel, il sort du jeu, orga et 112. Dites-le. Demandez comment il va maintenant.',
        'Aucune position à tenir, aucune mission pour ce groupe.',
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:halte|pause|repos\w*|arretez)\b/, text: 'Halte de 10 minutes à l\'abri : il boit, mange et se couvre. Répartissez son sac. Ensuite, on marche à son rythme.' });
      if (medic) must.push(join(medic.u, `Tenez-vous prêts à rejoindre ${me?.name ?? by} : un homme épuisé.`, `Rejoignez ${me?.name ?? by} et voyez l'homme épuisé : s'il doit sortir du jeu, dites-le-moi tout de suite.`));
      fallback = `${by}, halte de 10 minutes à l'abri : il boit, mange, se couvre, et on répartit son sac. Ensuite on marche à son rythme. S'il tremble ou devient confus, orga et 112 tout de suite. Comment va-t-il ?`;
      break;
    }
    case 'intel': {
      const home = /\b(?:zone de depart|notre base|notre qg|notre camp|notre position|nos lignes)\b/.test(body);
      if (at) draw.push(marker(at, 'Cache ennemie', 'interest-point', 'neutral', `Trouvée par ${by}.`));
      out.push(
        `${by.toUpperCase()} A TROUVÉ DU RENSEIGNEMENT ENNEMI. Le code marque l'endroit : ne posez pas d'autre marqueur.`,
        `Décision : 5 minutes, pas plus. Deux hommes photographient tout sans rien déplacer (cela peut être piégé), les autres se postent dehors et surveillent les accès : le propriétaire peut revenir. Puis on reprend l'objectif.`,
        ...(/\bradios?\b|\bfleches?\b/.test(body) ? [`Demandez le plus utile : ${[/\bradios?\b/.test(body) && 'le canal de la radio', /\bfleches?\b/.test(body) && 'ce que montrent les flèches'].filter(Boolean).join(', et ')}.`] : []),
        ...(home ? ['La carte vise NOTRE ZONE DE DÉPART : l\'ennemi la connaît et prépare peut-être une attaque. Prévenez toute l\'équipe dans le même message.'] : []),
      );
      if (me) must.push({ unit: me, ref: null, need: /\b(?:photo\w*|minutes?)\b/, text: 'Cinq minutes : deux hommes photographient sans rien déplacer, les autres tiennent les accès dehors. Ensuite, reprenez l\'objectif.' });
      if (home && helper) must.push({ unit: helper.u, text: 'L\'ennemi connaît notre zone de départ. Tenez-en les accès, face aux directions d\'arrivée probables, et rendez compte de tout mouvement.' });
      fallback = `${by}, 5 minutes : photographiez tout sans rien déplacer, le reste du groupe tient les accès, puis reprenez l'objectif.${home ? ' À tous : l\'ennemi connaît notre zone de départ, alerte sur les accès.' : ''}`;
      break;
    }
    default:
      break;
  }
  if (c.kinds.includes('leader')) {
    out.push(
      `LE CHEF DE ${(me?.name ?? 'CETTE ÉQUIPE').toUpperCase()} N'EST PLUS EN ÉTAT DE COMMANDER. ${by} prend le commandement, tout de suite : dites « vous prenez le commandement », sans condition. Attendre serait pire.`,
      `Puis un ordre simple et rassurant : tenir où il est, à couvert, rappeler un homme près de lui, dire ce qu'il voit et entend. Il n'est pas seul : dites qui l'appuie.`,
    );
    if (me && !must.some((m) => m.unit.id === me.id)) must.push({ unit: me, ref: null, need: new RegExp(`\\b(?:commandement|commande|ordres de)\\b`), text: `${by} prend le commandement de ${me.name} jusqu'à nouvel ordre. Regroupez-vous, tenez à couvert et rendez compte par ${by}.` });
    if (helper && !must.some((m) => m.unit.id === helper.u.id)) must.push(join(helper.u, `Tenez-vous prêts à appuyer ${me?.name ?? by}, dont le chef est hors combat.`, `Rejoignez ${me?.name ?? by} et couvrez-le : son chef est hors combat, ${by} commande.`));
    if (!c.kinds.includes('casualty')) fallback = `${by}, vous prenez le commandement${me ? ` de ${me.name}` : ''}. Restez à couvert, rappelez un homme près de vous et tenez. ${helper ? `${helper.u.name} vous appuie. ` : ''}Que voyez-vous ?`;
  }
  // « Vers le point Charlie » : c'est l'unité la plus proche de ce lieu qu'il faut prévenir.
  const spot = c.kinds.includes('threat') ? s.objects.find((o) => o.label && o.style.affiliation !== 'hostile' && plain(o.label).trim().length > 1 && body.includes(plain(o.label))) : undefined;
  // Le medic ne défend un point que s'il n'y a personne d'autre.
  const nearest = (p: LonLat) => { const idle = all.filter((u) => !e.taken.has(u.id)); const list = near(p, idle.some((u) => u.symbol !== 'medic') ? idle : all); return (list.find((x) => x.u.symbol !== 'medic') ?? list[0])?.u; };
  const target = c.kinds.includes('threat') ? (namedUnit(s, c.m.body, me) ?? (spot && nearest(middle(spot.geometry))) ?? null) : null;
  if (c.kinds.includes('threat') && !target) {
    out.push(`${by} SIGNALE UN ENNEMI EN MARCHE vers l'un de nos points. Prévenez toute l'équipe : combien, vers où, dans combien de temps. L'unité la plus proche de ce point s'y poste, à couvert, face à lui. ${by} garde le visuel, caché, et le suit de loin.`);
    if (!directed(c.kinds)) fallback = `Vu ${by}. À tous : ennemi en marche vers nous, à couvert et face à lui. ${by}, gardez le visuel : distance, direction ?`;
    need = { re: /\bvers (?:nous|notre|nos|le qg|vous)\b|\bfonce\w*\b|\bintercept\w*\b|\bbarre[rz]\b|\bminutes?\b|\bqg\b/, why: `prévenez l'équipe de ce que ${by} voit venir` };
  }
  if (target) {
    const eta = /(\d+) (?:min|minutes?)\b/.exec(plain(c.m.body))?.[1];
    const when = eta ? ` dans ${eta} min environ` : '';
    out.push(`ENNEMI EN APPROCHE VERS ${target.name.toUpperCase()}${when}, annoncé par ${by}. Prévenez d'abord ${target.name}, avec le délai : il se réoriente ou s'abrite avant tout le reste.`);
    const indoors = /\b(?:bunker|batiment|hangar|entrepot|maison|interieur)\b/.test(body);
    const flank = /\bflanc (droit|gauche)\b/.exec(body)?.[1];
    const watching = /\bpoint haut\b|\bon (?:les )?suit\b|\bpas d engagement\b|\bne nous ont pas vus\b|\bpeut pas les voir\b|\bvoit pas\b/.test(body);
    must.push({ unit: target, ref: indoors ? undefined : null, need: indoors ? undefined : /\b(?:face|flanc|droite?|gauche|pivot\w*|reorient\w*)\b/, text: `Ennemi en approche vers vous${when}, signalé par ${me?.name ?? by}. ${indoors ? 'Cherchez une autre sortie ou tenez les accès, silence radio sauf urgence.' : `Faites face ${flank ? `sur votre flanc ${flank}` : 'de ce côté'} tout de suite, à couvert, et laissez-les venir.`}` });
    if (me && me.id !== target.id) must.push(watching ? { unit: me, ref: null, text: `Gardez le visuel et guidez ${target.name} : distance, azimut, nombre, à chaque changement.` } : { unit: me, text: 'Retardez-les de loin, à couvert, puis décrochez avant d\'être fixés. Dites-moi leur avance.' });
    if (spot) out.push(`Il va vers « ${spot.label} » : ${target.name} est l'unité la plus proche de ce lieu, c'est elle qui le défend.`);
    const there = (spot && middle(spot.geometry)) ?? lastSeen(s, target)?.p ?? null;
    const flankers = near(there).find((x) => x.u.id !== target.id && x.u.symbol !== 'medic' && !must.some((m) => m.unit.id === x.u.id));
    if (flankers && !indoors) must.push({ unit: flankers.u, text: `Prenez de côté l'ennemi qui va sur ${target.name}, par le couvert, sans tirer dans la direction de ${target.name}.` });
    const seen = there && [...(c.report?.p && c.report.hostile ? [c.report.p] : []), ...s.objects.filter((o) => o.kind === 'marker' && o.style.affiliation === 'hostile').map((o) => middle(o.geometry))].filter((p) => distance(p, there) < 1500).sort((a, b) => distance(a, there) - distance(b, there))[0];
    if (seen && distance(seen, there) > 30) draw.push(shape('arrow', [seen, there], `Axe ennemi vers ${spot?.label ?? target.name}`.slice(0, 60), 'hostile'));
    out.push(seen ? 'Le code trace la flèche de l\'ennemi : ne la redessinez pas.' : `Personne n'a dit où est l'ennemi exactement : demandez à ${by} sa distance et son azimut.`);
    if (!directed(c.kinds)) fallback = `Vu ${by}. ${target.name}, ennemi vers vous${when}${flank ? `, flanc ${flank}` : ''} : ${indoors ? 'cherchez une autre sortie ou tenez vos accès' : 'faites face de ce côté, à couvert'}.`;
  }
  if (must.some((m) => !m.at)) out.push(`Ordres indispensables, un "order" chacun, avec vos mots : ${must.filter((m) => !m.at).map((m) => `${m.unit.name} (${m.text}${m.ref === undefined ? '' : m.ref ? ` "place" : {"ref":"${m.ref}","bearingDeg":null,"distanceM":null}` : ' "place" : null'})`).join(' ; ')}. Pas d'autre déplacement que ceux-là, sauf nécessité.`);
  const sentByCode = must.filter((m) => m.at).map((m) => m.unit.name);
  if (sentByCode.length) out.push(`L'ordre à ${sentByCode.join(', ')} part tout seul, avec le bon endroit : ne le donnez pas.`);
  for (const m of must) e.taken.add(m.unit.id);
  return { text: out.join('\n'), must, fallback, collect, fact, draw, ban, need };
}

/** Le plus grave d'abord. Un ennemi en marche vers un point que personne ne tient passe avant des hommes coincés : il a un délai, eux tiennent. */
export function urgency(c: Case, s: CampState): number {
  if (c.kinds.length === 1 && c.kinds[0] === 'threat' && !namedUnit(s, c.m.body, c.unit)) return KINDS.indexOf('trapped') - 0.5;
  return c.kinds.length ? Math.min(...c.kinds.map((k) => KINDS.indexOf(k))) : KINDS.length;
}

/** Situation encore en cours : ce qu'elle interdit tient quelques minutes, ou jusqu'à ce que le joueur lève le doute. */
export interface Open {
  kind: Kind;
  c: Case;
  at: number;
}
export const OPEN_MS = 10 * 60_000;

/** Pourquoi cet envoi contredit une situation en cours, ou null. `move` : unité et lieu d'un ordre. */
export function forbidden(open: readonly Open[], s: CampState, text: string, move: { unitId: string | null; from: LonLat | null; to: LonLat | null } | null): string | null {
  const doubt = grantsFire(text) ? open.find((o) => o.kind === 'fire' || o.kind === 'civil') : undefined;
  if (doubt) return doubt.kind === 'fire' ? `vous ne pouvez pas autoriser le tir : personne n'a identifié ce que ${doubt.c.m.senderName} a vu, ce sont peut-être des alliés. Dites « ne tirez pas » et faites-les identifier` : 'vous ne pouvez pas autoriser le tir : des civils sont près de la cible';
  if (!move) return null;
  const { unitId, from, to } = move;
  for (const { kind, c } of open) {
    const { unit } = c;
    if (kind === 'lost' && unitId && unitId === namedUnit(s, c.m.body, unit)?.id) return 'on n\'a plus de liaison avec cette unité : envoyez-en une autre voir';
    if (!to || !unit || unitId !== unit.id) continue;
    if (kind === 'drone' && (!from || distance(from, to) > 100)) return `un drone est au-dessus de ${unit.name} : on se disperse et on ne bouge plus, "place" vaut null`;
    if (kind === 'jam') return `${unit.name} ne voit plus sa carte : "place" vaut null, donnez des repères visibles ou un azimut`;
  }
  const swept = to && open.map((o) => o.kind === 'sniper' && lane(o.c.m.body, o.c.at ?? null)).find((z) => z && insideRing(to, z));
  if (swept) return 'ce lieu est dans la zone battue par le tireur : prenez un lieu à couvert, de côté';
  const trap = to && (s.reports ?? []).find((r) => r.what === 'Piège' && r.p && (distance(r.p, to) < TRAP_M || (from && distance(r.p, from) > TRAP_M && crosses(from, to, r.p))));
  return trap ? `un piège est signalé par ${trap.by} à cet endroit ou en chemin : arrêtez l'unité, ou donnez un lieu qui l'évite` : null;
}
/** Le trait droit de a à b passe-t-il près de p ? shortcut: ligne droite, les itinéraires des joueurs ne sont pas connus. */
function crosses(a: LonLat, b: LonLat, p: LonLat): boolean {
  const n = Math.max(1, Math.ceil(distance(a, b) / 20));
  for (let i = 0; i <= n; i++) if (distance([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n], p) < TRAP_M) return true;
  return false;
}
