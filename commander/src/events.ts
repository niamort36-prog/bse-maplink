import type { Flag, LiveSnapshot, MapObject, Message, Order, PlayerStatus } from '@bse/shared';
import { distance, type LonLat } from '@web/objects/geometry';
import { distinct } from './audience';
import type { CampState } from './protocol';
import { middle, nameOf, quote } from './summary';

/* Ce qui mérite que le commandant réagisse sans qu'on l'appelle, et ce qui a changé depuis son dernier point. Pur. */

export interface GameEvent {
  /** Un même événement répété (même clé) ne compte qu'une fois pendant un moment. */
  key: string;
  text: string;
  /** Marqueur concerné : sa référence est donnée à l'IA. */
  objectId?: string;
  /** Objectif du mode de jeu pris ou perdu : s'il y a un plan de mission, c'est lui qui continue ou se refait, pas un ordre à chaud qui le contredirait. */
  goal?: 'won' | 'lost';
  /** Drapeau menacé (alarme) : à verrouiller si possible. */
  flagId?: string;
}

/** Un contact déplacé de moins que cela est le même. */
const SAME_CONTACT_M = 60;
const ARRIVED_M = 60;
export const UNACKED_MS = 2 * 60_000;

const isHostile = (o: MapObject) => o.style.affiliation === 'hostile';
/** Case de 110 m environ. */
const near = (p: LonLat) => `${Math.round(p[0] * 700)},${Math.round(p[1] * 1000)}`;

/** Contact signalé sur la carte par un joueur : nouveau, ou vraiment déplacé. */
export function contactEvent(o: MapObject, before: MapObject | undefined, me: string): GameEvent | null {
  if (!isHostile(o) || o.ownerMembershipId === me) return null;
  const at = middle(o.geometry);
  if (before && isHostile(before) && distance(middle(before.geometry), at) < SAME_CONTACT_M) return null;
  // Trois joueurs qui signalent le même ennemi : un seul événement.
  return { key: `contact:${near(at)}`, text: `Contact ennemi signalé par ${o.ownerName}${o.label ? ` : ${quote(o.label)}` : ''}`, objectId: o.id };
}

/** Contact annoncé dans le chat, sans marqueur. « Pas de contact » n'en est pas un. */
export const chatEvent = (m: Message): GameEvent | null =>
  (m.channel === 'team' || m.channel === 'command') && /\b(?:contacts?|ennemis?)\b/i.test(m.body) && !/\b(?:pas|aucun|plus|sans|zéro)\b/i.test(m.body)
    ? { key: `chat:${m.senderMembershipId}`, text: `${m.senderName} écrit : ${quote(m.body)}` }
    : null;

export function flagEvent(f: Flag, before: Flag | undefined, team: string | null): GameEvent | null {
  if (!before || before.ownerTeamId === f.ownerTeamId) return null;
  const by = f.ownerTeamId === null ? 'redevient neutre' : f.ownerTeamId === team ? 'est pris par votre équipe' : 'est pris par l\'ennemi';
  return { key: `flag:${f.id}:${f.updatedAt}`, text: `Le drapeau ${quote(f.name)} ${by}`, goal: f.ownerTeamId === null ? undefined : f.ownerTeamId === team ? 'won' : 'lost' };
}

export function hitEvent(live: LiveSnapshot | null, membershipId: string, status: PlayerStatus, me: string): GameEvent | null {
  const m = live?.members.find((x) => x.membershipId === membershipId);
  if (!m || status !== 'hit' || m.status === 'hit' || membershipId === me) return null;
  const unit = live?.units.find((u) => u.id === m.unitId);
  return { key: `hit:${membershipId}`, text: `Homme touché (dans le jeu) : ${nameOf(m)}${unit ? `, ${unit.name}` : ''}` };
}

/** Ordres du commandant que personne n'a accusés depuis deux minutes. Au-delà de dix, il est trop tard pour relancer. */
export const unackedEvents = (orders: readonly Order[], me: string, now: number): GameEvent[] =>
  orders
    // Seul le dernier ordre donné à une unité compte : il remplace les précédents.
    .filter((o) => o.kind === 'order' && o.senderMembershipId === me)
    .filter((o, _, mine) => !mine.some((x) => x.unitId === o.unitId && Date.parse(x.createdAt) > Date.parse(o.createdAt)))
    .filter((o) => o.recipients.length > 0 && !o.recipients.some((r) => r.ackAt))
    .filter((o) => now - Date.parse(o.createdAt) >= UNACKED_MS && now - Date.parse(o.createdAt) < 5 * UNACKED_MS)
    // Clé par unité : relancer crée un nouvel ordre, qui ne doit pas être relancé à son tour.
    .map((o) => ({ key: `ack:${o.unitId}`, text: `Votre ordre à ${o.unitName ?? 'toute l\'équipe'} n'a aucun accusé de réception depuis plus de 2 minutes : ${quote(o.body)}` }));

/** Où se trouve chaque unité, par identifiant. */
export type UnitPlaces = ReadonlyMap<string, LonLat>;

export const arrived = (o: Order, units: UnitPlaces): boolean => {
  const p = o.unitId && units.get(o.unitId);
  return !!p && !!o.position && distance(p, [o.position.lon, o.position.lat]) <= ARRIVED_M;
};

/* ---------- Ménage ---------- */

/** Au-delà, une flèche sans suite n'a plus de sens. */
const OLD_ORDER_MS = 30 * 60_000;
/** Laisse aux joueurs le temps de voir une flèche, même si l'unité y est déjà. */
const SEEN_MS = 2 * 60_000;
/** Un marqueur ennemi d'un autre joueur, ou vu par drone, à cette distance confirme le sien. */
const CONFIRMS_M = 100;

/** Éléments du bot à retirer, et pourquoi : contacts que rien ne confirme, flèches d'ordres terminés. */
export function toClean(s: CampState, units: UnitPlaces, contactMs: number, now: number): Array<{ object: MapObject; why: string }> {
  const me = s.profile.membershipId;
  const mine = distinct(s).filter((o) => o.ownerMembershipId === me);
  const orders = s.orders.filter((o) => o.kind === 'order' && o.senderMembershipId === me);
  return mine.flatMap((o) => {
    const at = middle(o.geometry);
    if (isHostile(o)) {
      if (now - Date.parse(o.updatedAt) < contactMs) return [];
      const confirmed =
        s.objects.some((x) => x.ownerMembershipId !== me && isHostile(x) && now - Date.parse(x.updatedAt) < contactMs && distance(middle(x.geometry), at) <= CONFIRMS_M) ||
        s.droneContacts.some((c) => now - Date.parse(c.seenAt) < contactMs && distance([c.lon, c.lat], at) <= CONFIRMS_M);
      return confirmed ? [] : [{ object: o, why: 'contact non confirmé' }];
    }
    if (o.kind === 'marker' && o.style.affiliation === 'unknown') return now - Date.parse(o.updatedAt) < contactMs ? [] : [{ object: o, why: 'signalement ancien, jamais confirmé' }];
    if (o.kind === 'circle' || o.kind === 'polygon') return now - Date.parse(o.createdAt) > OLD_ORDER_MS ? [{ object: o, why: 'zone de plus de 30 min' }] : [];
    if (o.kind !== 'arrow' || now - Date.parse(o.createdAt) < SEEN_MS) return [];
    const end = o.geometry.type === 'LineString' ? o.geometry.coordinates.at(-1)! : at;
    const order = orders.filter((x) => x.position && distance([x.position.lon, x.position.lat], end) <= CONFIRMS_M).at(-1);
    if (order && arrived(order, units)) return [{ object: o, why: `${order.unitName ?? 'unité'} sur place` }];
    // Un nouvel ordre à la même unité, ailleurs, annule le précédent.
    if (order && orders.some((x) => x.unitId === order.unitId && Date.parse(x.createdAt) > Date.parse(order.createdAt) && x.position && distance([x.position.lon, x.position.lat], end) > CONFIRMS_M)) return [{ object: o, why: 'ordre remplacé' }];
    return now - Date.parse(o.createdAt) > OLD_ORDER_MS ? [{ object: o, why: 'flèche de plus de 30 min' }] : [];
  });
}

/* ---------- Point de situation ---------- */

/** Ce que le dernier point décrivait. */
export interface Sitrep {
  units: Map<string, { name: string; at: LonLat | null; count: string }>;
  contacts: Map<string, string>;
  flags: Map<string, { name: string; owner: string | null }>;
}
const MOVED_M = 150;

export function sitrep(s: CampState, units: UnitPlaces): Sitrep {
  const me = s.profile.membershipId;
  const members = (s.live?.members ?? []).filter((m) => m.membershipId !== me);
  const count = (id: string) => {
    const own = members.filter((m) => m.unitId === id);
    const fit = own.filter((m) => m.status === 'alive').length;
    return `${fit} en jeu sur ${own.length}`;
  };
  return {
    units: new Map((s.live?.units ?? []).filter((u) => members.some((m) => m.unitId === u.id)).map((u) => [u.id, { name: u.name, at: units.get(u.id) ?? null, count: count(u.id) }])),
    contacts: new Map(s.objects.filter((o) => isHostile(o)).map((o) => [o.id, o.label || 'sans nom'])),
    flags: new Map(s.flags.map((f) => [f.id, { name: f.name, owner: f.ownerTeamId }])),
  };
}

/** Ce qui a changé entre deux points ; vide : rien à dire, donc rien n'est envoyé. */
export function changes(before: Sitrep, now: Sitrep, team: string | null): string[] {
  const out: string[] = [];
  for (const [id, u] of now.units) {
    const old = before.units.get(id);
    if (!old) {
      out.push(`${u.name} rejoint la partie, ${u.count}`);
      continue;
    }
    if (old.count !== u.count) out.push(`${u.name} : ${u.count} (avant : ${old.count})`);
    const d = old.at && u.at ? distance(old.at, u.at) : 0;
    if (d >= MOVED_M) out.push(`${u.name} s'est déplacé de ${Math.round(d / 10) * 10} m`);
  }
  const fresh = [...now.contacts].filter(([id]) => !before.contacts.has(id)).length;
  const gone = [...before.contacts].filter(([id]) => !now.contacts.has(id)).length;
  if (fresh) out.push(`${fresh} nouveau${fresh > 1 ? 'x' : ''} contact${fresh > 1 ? 's' : ''} ennemi${fresh > 1 ? 's' : ''}`);
  if (gone) out.push(`${gone} contact${gone > 1 ? 's' : ''} retiré${gone > 1 ? 's' : ''} de la carte`);
  for (const [id, f] of now.flags) {
    const old = before.flags.get(id);
    if (old && old.owner !== f.owner) out.push(`drapeau ${quote(f.name)} ${f.owner === null ? 'neutre' : f.owner === team ? 'pris par nous' : 'pris par l\'ennemi'}`);
  }
  return out;
}
