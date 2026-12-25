import { describe, expect, it } from 'vitest';
import { destination } from '@web/objects/geometry';
import { changes, chatEvent, contactEvent, sitrep, toClean, unackedEvents } from '../events';
import { ago, CENTER, marker, ME, message, NOW, order, state, uuid } from './helpers';

const at = (m: number) => destination(CENTER, 90, m);
const unit = uuid(50);
const none = new Map();
const bot = { ownerMembershipId: ME };
const cleaned = (s: Parameters<typeof toClean>[0], units = none) => toClean(s, units, 10 * 60_000, NOW).map((c) => c.why);

describe('événements', () => {
  it('un contact déplacé de peu n\'est pas nouveau', () => {
    const before = marker(1, CENTER);
    expect(contactEvent(marker(1, at(20)), before, ME)).toBeNull();
    expect(contactEvent(marker(1, at(200)), before, ME)).not.toBeNull();
    expect(contactEvent(marker(1, CENTER, bot), undefined, ME)).toBeNull();
  });

  it('au chat : le contact, pas son absence', () => {
    expect(['Contact au nord !', '2 ennemis à la ferme'].every((t) => chatEvent(message(1, t)))).toBe(true);
    expect(['Aucun contact', 'on contacte Bravo', 'RAS'].some((t) => chatEvent(message(1, t)))).toBe(false);
  });
});

it('sans accusé : entre 2 et 10 min, et seulement le dernier ordre de l\'unité', () => {
  const to = (n: number, min: number, ack: string | null = null) => ({ ...order(n, 'order', ack), senderMembershipId: ME, unitId: unit, createdAt: ago(min) });
  const count = (...list: ReturnType<typeof to>[]) => unackedEvents(list, ME, NOW).length;
  expect([count(to(1, 1)), count(to(1, 3)), count(to(1, 11)), count(to(1, 3, ago(0))), count(to(1, 3), to(2, 1))]).toEqual([0, 1, 0, 0, 0]);
});

describe('ménage', () => {
  const old = { ...bot, updatedAt: ago(11), createdAt: ago(11) };
  it('un contact périmé reste s\'il est confirmé par un joueur ou un drone', () => {
    const mine = marker(1, CENTER, old);
    expect(cleaned(state({ objects: [mine] }))).toEqual(['contact non confirmé']);
    expect(cleaned(state({ objects: [{ ...mine, updatedAt: ago(9) }] }))).toEqual([]);
    expect(cleaned(state({ objects: [mine, marker(2, at(50))] }))).toEqual([]);
    expect(cleaned(state({ objects: [mine, marker(2, at(300))] }))).toHaveLength(1);
    expect(cleaned(state({ objects: [mine], droneContacts: [{ membershipId: uuid(9), teamId: null, lon: CENTER[0], lat: CENTER[1], seenAt: ago(1) } as never] }))).toEqual([]);
  });

  it('une flèche part quand l\'unité arrive, quand l\'ordre est remplacé, ou trop vieille', () => {
    const arrow = (min: number) => marker(3, CENTER, { ...bot, kind: 'arrow', createdAt: ago(min), style: { ...marker(3, CENTER).style, affiliation: 'friend' }, geometry: { type: 'LineString', coordinates: [CENTER, at(400)] } });
    const to = (n: number, m: number, min: number) => ({ ...order(n, 'order'), senderMembershipId: ME, unitId: unit, unitName: 'Alpha', createdAt: ago(min), position: { lon: at(m)[0], lat: at(m)[1] } });
    const s = state({ objects: [arrow(5)], orders: [to(1, 400, 5)] });
    expect(cleaned(s, new Map([[unit, CENTER]]))).toEqual([]);
    expect(cleaned(s, new Map([[unit, at(380)]]))).toEqual(['Alpha sur place']);
    expect(cleaned({ ...s, objects: [arrow(1)] }, new Map([[unit, at(380)]]))).toEqual([]);
    expect(cleaned({ ...s, orders: [...s.orders, to(2, 900, 1)] })).toEqual(['ordre remplacé']);
    expect(cleaned(state({ objects: [arrow(31)] }))).toEqual(['flèche de plus de 30 min']);
    expect(cleaned(state({ objects: [{ ...arrow(31), ownerMembershipId: uuid(101) }] }))).toEqual([]);
  });
});

it('point de situation : pertes, mouvement et contacts, rien si rien ne bouge', () => {
  const s = state();
  const before = sitrep(s, new Map([[unit, CENTER]]));
  expect(changes(before, sitrep(s, new Map([[unit, at(100)]])), null)).toEqual([]);
  const live = { ...s.live!, members: s.live!.members.map((m) => ({ ...m, status: 'out' as const })) };
  const after = changes(before, sitrep({ ...s, live, objects: [marker(1, CENTER)] }, new Map([[unit, at(300)]])), null);
  expect(after).toEqual(['Alpha : 0 en jeu sur 2 (avant : 1 en jeu sur 2)', 'Alpha s\'est déplacé de 300 m', '1 nouveau contact ennemi']);
});
