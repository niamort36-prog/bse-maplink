import { isInSubtree, type LiveUnit, type Message } from '@bse/shared';
import { bearing, distance, type LonLat } from '@web/objects/geometry';
import { plain } from './emergency';
import { maneuverUnits, menOf } from './forces';
import type { CampState } from './protocol';
import type { Report } from './reports';
import { orderProblem } from './sharing';

/*
 * Situations que le commandant doit entendre sans être appelé, et traiter d'une façon précise : demande de tir, civils,
 * touché sous le feu, équipe coincée, piège, drone, équipe perdue, munitions, brouillage. Le code les reconnaît, donne
 * les faits (qui est où) et les ordres indispensables ; le modèle parle et choisit le reste. Pur.
 */
export const KINDS = ['civil', 'fire', 'casualty', 'trapped', 'threat', 'trap', 'drone', 'lost', 'ammo', 'jam', 'request'] as const;
export type Kind = (typeof KINDS)[number];

/** « Notre drone » n'est pas une menace. */
export const DRONE = /\b(?:quadri\w*|rotors?|drones? (?:ennemi|hostile|inconnu|adverse)|(?<!notre |mon |votre )drone\b.{0,40}\b(?:au dessus|survole|tourne|repere|stationn\w+)|(?:survole\w*|reper\w+) par un drone)\b/;
export const TRAP = /\b(?:(?:un|des|le|les|du) pieges?|fils? tendus?|fil de detente|ied|explosifs?|mines?|(?:engin|colis|objet)s? suspects?)\b/;

/** Morceaux de phrase : une négation ne vaut que pour le sien. */
export const clauses = (s: string) => s.replace(/(\d)[.,](\d)/g, '$1$2').split(/[.!?;,:\n]+| mais /i).map(plain).filter((c) => c.trim());
const NOT = /\b(?:ne|n|pas|sans|aucune?|jamais|plus de|refus\w*)\b/;
const some = (body: string, re: RegExp) => clauses(body).some((c) => re.test(c) && !NOT.test(c));

const TESTS: Record<Kind, (body: string, t: string) => boolean> = {
  civil: (b) => some(b, /\b(?:civils?(?! (?:blanc|noir|gris|rouge|bleu|vert|modifie))|femmes?|enfants?|gamins?|promeneurs?|passants?|randonneurs?|otages?)\b/) && !some(b, /\b(?:c est|c etait|juste) (?:un |une |des )?(?:civils?|promeneurs?|passants?|randonneurs?)\b/),
  fire: (b, t) =>
    /\b(?:autorisation|permission|accord)\b.{0,25}\b(?:tir|tirer|feu|engager|engagement)\b|\bfenetre de tir\b|\bdemand\w+ (?:le )?feu vert\b/.test(t) || (/\?\s*$/m.test(b) && /\b(?:on|je|peut on|puis je) (?:peu[xt]? )?(?:les? )?(?:tire|tirer|engage|engager|ouvre|ouvrir le feu|allume|shoote)\b/.test(t)),
  casualty: (b, t) => some(b, /\btouchee?s?\b/) && /\b(?:medics?|evacuation|evacuer|garrot|brancard|bouger|sous le feu)\b/.test(t),
  trapped: (b) => some(b, /\b(?:pieges?|coinces?|bloques?|enfermes?)\b.{0,20}\b(?:interieur|dedans|dans)\b|\b(?:on est|nous sommes|sommes) (?:tous )?(?:pieges|coinces|bloques|enfermes|encercles)\b|\beboulement\b/),
  threat: (b, t) => some(b, /\b(?:ennemis?|ennemies?|hostiles?|adverses?|blindes?)\b/) && /\b(?:eta|arriv\w+|approch\w+|fonc\w+|se dirige\w*|direction|dans \d+ minutes?)\b/.test(t),
  trap: (b) => some(b, TRAP),
  drone: (b) => some(b, DRONE),
  lost: (_, t) => /\b(?:perdu|perdue|plus|sans)\b.{0,12}\b(?:visuel|contact|tracking|liaison|signal|nouvelles)\b.{0,40}\b(?:de|d|avec)\b(?! (?:l |les? |la )?(?:ennemi|cible|adversaire|drone))/.test(t) || /\b(?:ne )?repond(?:ent)? (?:plus|pas)\b|\bdisparu de la carte\b/.test(t),
  ammo: (_, t) =>
    /\b(?:munitions?|billes|chargeurs?|fumigenes?|gaz|batteries?)\b/.test(t) && /\b(?:red|black|rouge|noir|plus de|plus que|moins d|a sec|a court|vides?|presque plus|bientot plus|manque|faut|dernier)\b/.test(t) || /\b(?:reapprovisionnement|ravitaillement|reappro|ravito)\b/.test(t) && /\b(?:besoin|demand\w+|faut|si on)\b/.test(t),
  jam: (_, t) => /\bbrouill(?:age|es?|ent)\b(?! de guerre)|\bbruit blanc\b|\baveugles? sur la carte\b|\bplus de (?:gps|carte)\b|\bgps\b.{0,40}\b(?:mer|faux|deconne|n importe quoi|marche plus|perdu|hs)\b|\b(?:tablettes?|maplink|carte|telephones?)\b.{0,30}\b(?:vrille|plante\w*|bug\w*|marche plus|hs|fige\w*)\b/.test(t),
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

const UNSURE = /\b(?:peut etre|je crois|je pense|sans doute|surement|on dirait|probablement|pas sur)\b/;
/** Le joueur sur place lève le doute : il dit qui c'est, que les civils ou le drone sont partis, que sa carte remarche. */
export function clears(kind: Kind, body: string): boolean {
  const said = body.split(/(?<=[.!?])\s+/).filter((x) => !/\?\s*$/.test(x)).join(' ');
  if (UNSURE.test(plain(said))) return false;
  if (kind === 'fire') return some(said, /\b(?:identifies?|confirmes?|confirme|reconnus?|brassards?|mot de passe)\b/) && some(said, /\b(?:ennemis?|hostiles?|adverses?|adversaires?|rouges)\b/);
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
}
/** Ordre indispensable : si le modèle l'oublie, le code le donne. */
export interface Must {
  unit: LiveUnit;
  text: string;
  /** Où aller ; null : sur place ; undefined : le modèle choisit. */
  ref?: string | null;
  /** Ce que l'ordre doit contenir, quel que soit son style (texte passé par `plain`). */
  need?: RegExp;
}
export interface Handling {
  text: string;
  must: Must[];
  fallback: string;
  /** Où regrouper les touchés. */
  collect: string | null;
  /** Mesure que les joueurs doivent lire : dite par le code, jamais par le modèle. */
  fact: string | null;
}
export interface Env {
  s: CampState;
  now: number;
  /** Référence d'une unité, si sa position est connue. */
  ref: (u: LiveUnit) => string | null;
  landmark: (p: LonLat) => string | null;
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
  const t = plain(body);
  return [...(s.live?.units ?? [])].sort((a, b) => b.name.length - a.name.length).find((u) => u.id !== but?.id && t.includes(` ${plain(u.name).trim()} `)) ?? null;
}
const LOGISTIC = /\b(?:convoi|logistique|ravitaillement|transport)\b/;
/** Un allié à cette distance d'une cible peut être la cible : GPS en retard, position décalée. */
const FRIEND_M = 300;
export const TRAP_M = 60;

export function handle(c: Case, e: Env): Handling {
  const { s, now } = e;
  const by = c.m.senderName;
  const me = c.unit;
  const free = maneuverUnits(s, now).filter((u) => !e.taken.has(u.id) && !LOGISTIC.test(plain(u.name)) && u.id !== me?.id && !(me && isInSubtree(s.live?.units ?? [], me.id, u.id)));
  const at = (me && lastSeen(s, me)?.p) ?? c.report?.p ?? null;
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
      fallback = `${by}, est-ce dans le jeu ou pour de vrai ? Si c'est le jeu, cherchez une autre sortie et tenez les ouvertures, on vient vers vous.`;
      break;
    case 'trap': {
      const stop = all.filter((u) => LOGISTIC.test(plain(u.name)));
      out.push(
        `PIÈGE SIGNALÉ PAR ${by.toUpperCase()}. Le code le marque et refuse d'y envoyer quelqu'un : ne posez pas d'autre marqueur du piège.`,
        `D'abord arrêter ceux qui doivent passer là${stop.length ? ` : ${stop.map((u) => u.name).join(', ')}` : ' : dites à toute l\'équipe d\'éviter l\'endroit'}.`,
        `Dites à ${by} : ne rien toucher, reculer, surveiller les abords, et chercher un passage à l'écart pour le contournement. Demandez de quel côté on peut passer.`,
      );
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
    default:
      break;
  }
  const target = c.kinds.includes('threat') ? namedUnit(s, c.m.body, me) : null;
  if (target) {
    const eta = /(\d+) (?:min|minutes?)\b/.exec(plain(c.m.body))?.[1];
    const when = eta ? ` dans ${eta} min environ` : '';
    out.push(`ENNEMI EN APPROCHE VERS ${target.name.toUpperCase()}${when}, annoncé par ${by}. Prévenez d'abord ${target.name}, avec le délai. ${me?.name ?? by} retarde de loin puis décroche, sans se laisser fixer.`);
    must.push({ unit: target, text: `Ennemi en approche vers vous${when}, signalé par ${me?.name ?? by}. Cherchez une autre sortie ou tenez les accès, silence radio sauf urgence.` });
    if (me && me.id !== target.id) must.push({ unit: me, text: 'Retardez-les de loin, à couvert, puis décrochez avant d\'être fixés. Dites-moi leur avance.' });
    if (!directed(c.kinds)) fallback = `Vu ${by}. ${target.name}, ennemi vers vous${when} : cherchez une autre sortie ou tenez vos accès.`;
  }
  if (must.length) out.push(`Ordres indispensables, un "order" chacun, avec vos mots : ${must.map((m) => `${m.unit.name} (${m.text}${m.ref === undefined ? '' : m.ref ? ` "place" : {"ref":"${m.ref}","bearingDeg":null,"distanceM":null}` : ' "place" : null'})`).join(' ; ')}. Pas d'autre déplacement que ceux-là, sauf nécessité.`);
  for (const m of must) e.taken.add(m.unit.id);
  return { text: out.join('\n'), must, fallback, collect, fact };
}

/** Le plus grave d'abord. */
export const urgency = (c: Case) => Math.min(...c.kinds.map((k) => KINDS.indexOf(k)));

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
  const trap = to && (s.reports ?? []).find((r) => r.what === 'Piège' && r.p && (distance(r.p, to) < TRAP_M || (from && distance(r.p, from) > TRAP_M && crosses(from, to, r.p))));
  return trap ? `un piège est signalé par ${trap.by} à cet endroit ou en chemin : arrêtez l'unité, ou donnez un lieu qui l'évite` : null;
}
/** Le trait droit de a à b passe-t-il près de p ? shortcut: ligne droite, les itinéraires des joueurs ne sont pas connus. */
function crosses(a: LonLat, b: LonLat, p: LonLat): boolean {
  const n = Math.max(1, Math.ceil(distance(a, b) / 20));
  for (let i = 0; i <= n; i++) if (distance([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n], p) < TRAP_M) return true;
  return false;
}
