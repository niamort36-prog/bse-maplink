import type { LiveMember, LiveUnit, Message } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '@web/objects/geometry';
import type { ICONS } from './actions';
import { kindsOf, type Kind } from './cases';
import { plain } from './emergency';
import { fatigueOf, maneuverUnits, menOf } from './forces';
import { TIRED } from './fatigue';
import { clauses, geometry, TRAP } from './radio';
import type { CampState } from './protocol';

/*
 * « Je vois une lumière à 300 m, azimut 276 » : le code reconnaît le signalement et calcule le point depuis la position du
 * joueur. Le modèle ne calcule rien, et ne décide pas que c'est un ennemi. Pur.
 */
export interface Report {
  /** Message d'origine. */
  id: string;
  at: number;
  /** « Lumière ». */
  what: string;
  /** Le joueur a dit « contact » ou « ennemi » : ce n'est plus un simple indice. */
  hostile: boolean;
  by: string;
  byId: string;
  distanceM: number | null;
  bearingDeg: number | null;
  /** Ce que le joueur a écrit, pour choisir le symbole. */
  text?: string;
  /** Cases de la fiche de contact (`sheet.ts`), quand l'IA l'a remplie. */
  nature?: import('./sheet').Sheet['nature'];
  armed?: boolean;
  count?: number;
  /** null : il manque la distance, l'azimut ou la position du joueur. */
  p: LonLat | null;
}

const WHAT: ReadonlyArray<[RegExp, string]> = [
  [TRAP, 'Piège'],
  [/\b(?:lumieres?|lampes?|lueurs?|torches?|lasers?)\b/, 'Lumière'],
  [/\b(?:tirs?|coups? de feu|rafales?|detonations?)\b/, 'Tirs'],
  [/\b(?:bruits?|craquements?)\b/, 'Bruit'],
  [/\bvoix\b/, 'Voix'],
  [/\b(?:silhouettes?|ombres?)\b/, 'Silhouette'],
  [/\bfumees?\b/, 'Fumée'],
  [/\b(?:vehicules?|voitures?|quads?|motos?|pick ?up|camions?|fourgons?)\b/, 'Véhicule'],
  [/\b(?:mouvements?|ca bouge)\b/, 'Mouvement'],
  [/\bgroupe de \d+\b/, 'Groupe'],
  [/\b(?:personnes?|individus?|hommes?)\b/, 'Présence'],
  [/\b(?:quelqu un|du monde|un type|un gars|des gens|des gars)\b/, 'Présence'],
];
const HOSTILE = /\b(?:contacts?|ennemis?|ennemies?|hostiles?|opfor)\b/;
/** « Ce sont des ennemis », « possible opfor », « ils sont armés » : il parle de ce qu'il a déjà situé. */
const CONFIRMS = /\b(?:opfor|(?:ce sont|c est) (?:bien )?(?:des |un |l )?(?:ennemi\w*|hostiles?|adversaires?)|(?:ennemis?|hostiles?) (?:identifies?|confirmes?)|identifie\w* .{0,30}ennemi\w*|(?:sont|est) armes?|portent? (?:des |une? )?(?:repliques?|armes?)|confirm\w* (?:comme |en )?(?:des )?(?:ennemi\w*|hostiles?)|(?:passe\w*|met\w*|marque\w*|classe\w*) .{0,30}\ben (?:ennemi\w*|hostiles?))\b/;
const FOLLOW_MS = 10 * 60_000;
const SEEN = /\b(?:vois|voit|voyons|apercois|apercoit|entends|entend|entendons|repere|observe|observons|remarque|signale|distingue|detecte|il y a|(?:j ai|on a|nous avons) (?:une?|du|des|de la|vu|vue|entendu|repere|apercu))\b/;
const NOT_SEEN = /\b(?:ne|n|pas(?! (?:loin|tres loin))|aucune?|rien|zero|impossible)\b/;

/** Ces messages citent des choses vues sans signaler un contact : `cases.ts` les marque à sa façon. */
const ELSEHOW: readonly Kind[] = ['terrain', 'intel', 'prisoner', 'breakdown', 'intrusion'];

const FRESH_MS = 3 * 60_000;

/** Signalement contenu dans un message, ou null. `before` : les précédents, qu'un « 300 m, azimut 276 » peut compléter. */
export function readReport(m: Pick<Message, 'id' | 'body' | 'senderMembershipId' | 'senderName'>, sender: LiveMember | undefined, before: readonly Report[], now: number): Report | null {
  if (!sender || !m.senderMembershipId || kindsOf(m.body).some((k) => ELSEHOW.includes(k))) return null;
  const t = plain(m.body);
  // « Je me suis perdu en suivant un bruit » : c'est lui qu'il faut aider, pas le bruit.
  if (/\b(?:suis|sommes|est) (?:completement |tous )?perdue?s?\b/.test(t)) return null;
  const where = geometry(m.body);
  // « L'autre est parti à 100 m azimut 85 de leur position » : on part du point déjà signalé, pas du joueur.
  const base = before.filter((r) => r.byId === sender.membershipId && r.p && now - r.at < FOLLOW_MS).at(-1);
  if (base && where.distanceM !== null && where.bearingDeg !== null && /\b(?:de (?:leurs?|sa|son) (?:position|emplacement|poste)|d eux|depuis (?:eux|leur position))\b/.test(t)) {
    const p = destination(base.p!, where.bearingDeg, where.distanceM);
    const me = sender.position && ([sender.position.lon, sender.position.lat] as LonLat);
    return { ...base, id: m.id, at: now, p, distanceM: me ? distance(me, p) : where.distanceM, bearingDeg: me ? bearing(me, p) : where.bearingDeg, text: `Une personne${symbolOf(base.text ?? '')?.armed ? ' armée' : ''}` };
  }
  // Ni distance ni direction : c'est le point qu'il a signalé avant, maintenant tenu pour ennemi.
  const spotted = before.filter((r) => r.byId === sender.membershipId && r.p && now - r.at < FOLLOW_MS).at(-1);
  const affirmed = m.body.split(/(?<=[.!?])\s+/).map((x) => (/\?\s*$/.test(x) ? x.slice(0, Math.max(0, x.lastIndexOf(','))) : x)).join(' ');
  if (spotted && where.distanceM === null && where.bearingDeg === null && clauses(affirmed).some((c) => CONFIRMS.test(c) && !NOT_SEEN.test(c))) {
    return { ...spotted, id: m.id, at: now, what: 'Contact', hostile: true, text: `${spotted.text ?? ''}. ${m.body}` };
  }
  // Une négation ne vaut que pour son morceau de phrase : « pick-up à 200 m, ils ne nous ont pas vus » reste un signalement.
  // La distance compte dans la phrase qui dit la chose vue : « impossible d'y poser un véhicule. Un champ à 300 m » ne signale rien.
  const seen = clauses(m.body).filter((c) => !NOT_SEEN.test(c));
  const enemy = seen.some((c) => HOSTILE.test(c));
  const what = WHAT.find(([re]) => seen.some((c) => re.test(c)))?.[1] ?? (enemy ? 'Contact' : undefined);
  // Celui qui voit un piège est à côté.
  if (what === 'Piège') {
    where.distanceM ??= 0;
    where.bearingDeg ??= 0;
  }
  const described = enemy ? where.distanceM !== null && where.bearingDeg !== null : m.body.split(/(?<=[.!?])\s+/).some((s) => {
    const g = geometry(s);
    return g.distanceM !== null && g.bearingDeg !== null && clauses(s).some((c) => !NOT_SEEN.test(c) && WHAT.some(([re]) => re.test(c)));
  });
  const told = !!what && (what === 'Piège' || described || seen.some((c) => SEEN.test(c))) && !(/\?\s*$/.test(m.body) && !/\b(?:je|j|on|nous)\b/.test(t));
  const open = before.filter((r) => r.byId === sender.membershipId && !r.p && now - r.at < FRESH_MS).at(-1);
  const completes = !what && open && (where.distanceM !== null || where.bearingDeg !== null);
  if (!told && !completes) return null;
  const distanceM = where.distanceM ?? (completes ? open.distanceM : null);
  const bearingDeg = where.bearingDeg ?? (completes ? open.bearingDeg : null);
  const pos = sender.position && now - Date.parse(sender.position.recordedAt) <= FRESH_MS ? sender.position : null;
  const name = told ? what : open!.what;
  return {
    id: m.id, at: now, text: completes ? `${open!.text ?? ''}. ${m.body}` : m.body, what: name, hostile: told ? enemy || what === 'Piège' : open!.hostile, by: sender.callsign || sender.nickname, byId: sender.membershipId, distanceM, bearingDeg,
    p: pos && distanceM !== null && bearingDeg !== null ? destination([pos.lon, pos.lat], bearingDeg, distanceM) : null,
  };
}

const ARMED = /\b(?:armee?s?|armes?|armements?|repliques?|fusils?|pistolets?|holsters?)\b/;
const PEOPLE = /\b(?:silhouettes?|personnes?|hommes?|femmes?|gars|types?|individus?|quelqu un|des gens|du monde|groupe|combattants?|tireurs?|conducteur|passagers?)\b/;
const FOE = /\b(?:opfor|ennemis?|ennemies?|hostiles?)\b/;
const VEHICLE = /\b(?:pick ?up|vehicules?|voitures?|camions?|fourgons?|quads?|motos?|jeeps?|4x4)\b/;

/** Du plus précis au plus général : le premier qui correspond l'emporte. */
const SYMBOLS: ReadonlyArray<[RegExp, keyof typeof ICONS, string]> = [
  [/\b(?:helicos?|helicopteres?)\b/, 'nato-helicopter', 'Hélicoptère'],
  [/\btelepilotes?\b|\bpilote de drone\b/, 'uav-operator', 'Télépilote de drone'],
  [/\b(?:drones?|quadricopteres?)\b/, 'uav', 'Drone'],
  [/\b(?:chars? d assaut|un char|des chars|tanks?)\b/, 'nato-tank', 'Char'],
  [/\b(?:blindes?|vbci|vab)\b/, 'mechanized-armor', 'Blindé'],
  [/\bmortiers?\b/, 'mortar', 'Mortier'],
  [/\b(?:rpg|anti ?char|lance roquettes?)\b/, 'anti-tank', 'Antichar'],
  [/\blance grenades?\b/, 'nato-grenade-launcher', 'Lance-grenades'],
  [/\b(?:mitrailleuses?|mitrailleurs?|minimi)\b/, 'nato-light-mg', 'Mitrailleuse'],
  [/\b(?:snipers?|tireurs? (?:d elite|isole|embusque)s?)\b/, 'sniper', 'Tireur isolé'],
  [/\b(?:ambulances?)\b/, 'nato-ambulance', 'Ambulance'],
  [/\b(?:camions?|poids lourds?)\b/, 'nato-truck', 'Camion'],
  [/\b(?:medics?|infirmiers?|secouristes?)\b/, 'medical', 'Personnel médical'],
  [/\b(?:demineurs?)\b/, 'nato-eod', 'Démineurs'],
  [/\b(?:sapeurs?|genie)\b/, 'engineer', 'Génie'],
  [/\b(?:forces speciales|commandos?)\b/, 'sf', 'Forces spéciales'],
  [/\b(?:poste de commandement|pc ennemi|officier|leur chef)\b/, 'command', 'Commandement'],
  [/\b(?:antennes? radio|relais radio)\b/, 'relay-radio', 'Relais radio'],
  [/\b(?:eclaireurs?|reconnaissance ennemie|reco (?:ennemie|adverse))\b/, 'reco', 'Reconnaissance'],
  [/\b(?:bunkers?|blockhaus|casemate)\b/, 'structure-bunker', 'Bunker'],
  [/\b(?:trous? de combat|tranchees?)\b/, 'structure-foxhole', 'Trou de combat'],
  [/\b(?:barrage routier|barrages? sur la route|barricade|route barree)\b/, 'structure-roadblock', 'Barrage routier'],
  [/\b(?:fob|base avancee)\b/, 'structure-fob', 'Base avancée'],
  [/\b(?:avant poste|poste avance|campement|bivouac)\b/, 'structure-outpost', 'Poste avancé'],
];

export interface Symbol {
  /** Clé du catalogue de MapLink. */
  icon: keyof typeof ICONS;
  label: string;
  armed: boolean;
}

/** Symbole APP-6 de MapLink qui correspond à ce que le joueur décrit ; null : ni personne ni engin. */
/** Combien de personnes, d'après la dernière mention chiffrée ; null : pas dit. */
export function countOf(body: string): number | null {
  const words: Record<string, number> = { un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10 };
  const last = [...plain(body).matchAll(/\b(\d{1,2}|une?|deux|trois|quatre|cinq|six|sept|huit|neuf|dix) (?:pax|personnes?|individus?|hommes?|hostiles?|ennemis?|silhouettes?|cibles?)\b/g)].at(-1)?.[1];
  return last ? (words[last] ?? Number(last)) : null;
}

export function symbolOf(body: string): Symbol | null {
  const t = clauses(body).filter((c) => !NOT_SEEN.test(c)).join(' ');
  if (TRAP.test(t)) return null;
  const armed = ARMED.test(t);
  const people = armed || PEOPLE.test(t);
  const is = (icon: Symbol['icon'], label: string): Symbol => ({ icon, label, armed });
  const known = SYMBOLS.find(([re]) => re.test(t));
  if (known) return is(known[1], known[2]);
  if (VEHICLE.test(t)) return people ? is('infantry-motorized', 'Véhicule avec personnel') : is('transportation', 'Véhicule');
  // « Pick-up hostile » reste un véhicule ; « des hostiles », sans engin, ce sont des gens.
  return people || FOE.test(t) ? is('infantry', 'Personnel') : null;
}

/** Nom du lieu signalé, assez précis pour que les positions se calculent autour de lui. */
export const reportName = (r: Report) => `${r.what} de ${r.by}`;

/** Unité à envoyer voir : une reco d'abord, puis la plus proche ; jamais une unité fatiguée, ni celle qui regarde déjà s'il y en a une autre. */
export function scout(s: CampState, r: Report, now: number, busy: (u: LiveUnit) => boolean = () => false): LiveUnit | null {
  const watching = s.live?.members.find((m) => m.membershipId === r.byId)?.unitId;
  const far = (u: LiveUnit) => {
    const at = r.p && menOf(s, u.id).flatMap((m) => (m.position && m.status !== 'out' ? [distance([m.position.lon, m.position.lat], r.p!)] : []));
    return at?.length ? Math.min(...at) : Infinity;
  };
  const rank = (u: LiveUnit) => (busy(u) ? 3 : u.id === watching ? 2 : u.symbol === 'recon' ? 0 : 1);
  return maneuverUnits(s, now).filter((u) => (fatigueOf(s, u.id) ?? 0) < TIRED).sort((a, b) => rank(a) - rank(b) || far(a) - far(b))[0] ?? null;
}

/** Quoi faire d'un simple indice, en clair : essayé, sans cela le modèle conclut à l'ennemi et déplace toute l'équipe. */
export function instructions(r: Report, ref: string | null, unit: LiveUnit | null, position: string | null, channel: string, sure = false): string {
  const missing = [r.distanceM === null && 'la distance', r.bearingDeg === null && 'l\'azimut'].filter(Boolean).join(' et ');
  const ask = missing ? `Il vous manque ${missing} depuis sa position : demandez-le` : 'Posez-lui une question utile, une seule (fixe ou mobile ? combien ? depuis quand ?)';
  const to = channel === 'dm' ? `"say" en "dm" à ${r.by}` : `"say" en "${channel === 'command' ? 'command' : 'team'}"`;
  return [
    `SIGNALEMENT À VÉRIFIER. ${r.by} signale : ${r.what.toLowerCase()}${ref ? `, au point ${ref}. Le code le marque sur la carte : ne posez ni marqueur ni dessin` : ', à un endroit encore inconnu'}.`,
    'On ne sait PAS ce que c\'est : allié, habitant, voiture ou adversaire. Dites « à identifier », jamais « ennemi » ni « contact ».',
    ref && unit ? 'Exactement deux actions :' : 'Une seule action :',
    `1. ${to}, à ${r.by} : réagissez à ce qu'il voit ou entend, dites-lui de rester à couvert. ${ask}.${ref && unit ? (sure ? ` Dites-lui que ${unit.name} va voir, sans parler à ${unit.name} ici.` : ' Ne dites pas encore qui va voir : l\'orga doit valider.') : ''}`,
    ...(ref && unit ? [`2. "order" à ${unit.name}, seule : aller observer ce point à distance, sans tirer. Dites ce que vous voulez savoir dans leur compte rendu (ce que c'est, et s'il y a quelqu'un : combien, ce qu'ils font). "place" : {"ref":"${position ?? ref}","bearingDeg":null,"distanceM":null}. Les autres unités ne bougent pas.`] : []),
  ].join('\n');
}
