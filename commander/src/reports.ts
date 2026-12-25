import type { LiveMember, LiveUnit, Message } from '@bse/shared';
import { destination, distance, type LonLat } from '@web/objects/geometry';
import { clauses, TRAP } from './cases';
import { plain } from './emergency';
import { fatigueOf, maneuverUnits, menOf } from './forces';
import { TIRED } from './fatigue';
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
  [/\b(?:vehicules?|voitures?|quads?|motos?)\b/, 'Véhicule'],
  [/\b(?:mouvements?|ca bouge)\b/, 'Mouvement'],
  [/\bgroupe de \d+\b/, 'Groupe'],
  [/\b(?:quelqu un|du monde|un type|un gars|des gens|des gars)\b/, 'Présence'],
];
const HOSTILE = /\b(?:contacts?|ennemis?|ennemies?|hostiles?)\b/;
const SEEN = /\b(?:vois|voit|voyons|apercois|apercoit|entends|entend|entendons|repere|observe|observons|remarque|signale|distingue|detecte|il y a|(?:j ai|on a|nous avons) (?:une?|du|des|de la|vu|vue|entendu|repere|apercu))\b/;
const NOT_SEEN = /\b(?:ne|n|pas(?! (?:loin|tres loin))|aucune?|rien|zero)\b/;
const SIDES: Record<string, number> = { nord: 0, 'nord est': 45, est: 90, 'sud est': 135, sud: 180, 'sud ouest': 225, ouest: 270, 'nord ouest': 315 };
/** « À 300 m de la ferme » part de la ferme, pas du joueur. */
const ELSEWHERE = '(?! (?:de|du|d|des) (?!moi|nous|notre|ma|mon|nos))';
const MAX_M = 2000;

function geometry(text: string): { distanceM: number | null; bearingDeg: number | null } {
  // « 1,5 km » et « 276° » : avant que `plain` n'efface la virgule et le degré.
  const t = plain(text.replace(/(\d)[.,](\d)/g, '$1virgule$2').replace(/°/g, ' degres ').replace(/(\d)(?=(?:k?m|m[eè]tres?|kilom)\b)/gi, '$1 '));
  const d = new RegExp(` (\\d+(?:virgule\\d+)?) (km|kilometres?|m|metres?)\\b${ELSEWHERE}`).exec(t);
  const meters = d && Number(d[1]!.replace('virgule', '.')) * (d[2]!.startsWith('k') ? 1000 : 1);
  const a = /\b(?:azimuts?|azimuth|cap)(?: (?:a|au|de|du|le))? (\d{1,3})\b/.exec(t) ?? / (\d{1,3}) degres?\b/.exec(t) ?? / dans (?:mon|le|notre|son) (\d{3})(?! (?:m|metres?|km)\b)\b/.exec(t) ?? / au (\d{3})(?! (?:m|metres?|km)\b)\b/.exec(t);
  const side = new RegExp(` (?:au|a l|plein|cote|direction|vers le|vers l) ((?:nord|sud)(?: est| ouest)?|est|ouest)\\b${ELSEWHERE}`).exec(t);
  const deg = a ? Number(a[1]) : side ? SIDES[side[1]!]! : null;
  return { distanceM: meters && meters <= MAX_M ? meters : null, bearingDeg: deg !== null && deg <= 360 ? deg % 360 : null };
}

const FRESH_MS = 3 * 60_000;

/** Signalement contenu dans un message, ou null. `before` : les précédents, qu'un « 300 m, azimut 276 » peut compléter. */
export function readReport(m: Pick<Message, 'id' | 'body' | 'senderMembershipId' | 'senderName'>, sender: LiveMember | undefined, before: readonly Report[], now: number): Report | null {
  if (!sender || !m.senderMembershipId) return null;
  const t = plain(m.body);
  const where = geometry(m.body);
  // Une négation ne vaut que pour son morceau de phrase : « pick-up à 200 m, ils ne nous ont pas vus » reste un signalement.
  const seen = clauses(m.body).filter((c) => !NOT_SEEN.test(c));
  const enemy = seen.some((c) => HOSTILE.test(c));
  const what = WHAT.find(([re]) => seen.some((c) => re.test(c)))?.[1] ?? (enemy ? 'Contact' : undefined);
  // Celui qui voit un piège est à côté.
  if (what === 'Piège') {
    where.distanceM ??= 0;
    where.bearingDeg ??= 0;
  }
  const told = !!what && (what === 'Piège' || seen.some((c) => SEEN.test(c)) || (where.distanceM !== null && where.bearingDeg !== null)) && !(/\?\s*$/.test(m.body) && !/\b(?:je|j|on|nous)\b/.test(t));
  const open = before.filter((r) => r.byId === sender.membershipId && !r.p && now - r.at < FRESH_MS).at(-1);
  const completes = !what && open && (where.distanceM !== null || where.bearingDeg !== null);
  if (!told && !completes) return null;
  const distanceM = where.distanceM ?? (completes ? open.distanceM : null);
  const bearingDeg = where.bearingDeg ?? (completes ? open.bearingDeg : null);
  const pos = sender.position && now - Date.parse(sender.position.recordedAt) <= FRESH_MS ? sender.position : null;
  const name = told ? what : open!.what;
  return {
    id: m.id, at: now, what: name, hostile: told ? enemy || what === 'Piège' : open!.hostile, by: sender.callsign || sender.nickname, byId: sender.membershipId, distanceM, bearingDeg,
    p: pos && distanceM !== null && bearingDeg !== null ? destination([pos.lon, pos.lat], bearingDeg, distanceM) : null,
  };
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
