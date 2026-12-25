import type { Order } from '@bse/shared';
import { destination } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { answerText, asksReport, isRecon, isThere, nudge, readAnswer, replaced, type Mission } from '../missions';
import { CENTER, member, NOW, state, uuid } from './helpers';

const MIN = 60_000;
const mission = (extra: Partial<Mission> = {}): Mission => ({ id: uuid(900), unitId: uuid(50), unitName: 'Alpha', what: 'une lumière', goal: CENTER, target: null, sentAt: NOW, arrivedAt: null, heardAt: NOW, nudges: 0, ...extra });

describe('compte rendu d\'une unité envoyée voir', () => {
  it('l\'ordre dit où rendre compte, une seule fois', () => {
    expect(asksReport('Allez observer la lumière')).toBe('Allez observer la lumière. Votre compte rendu dans « Équipe ».');
    expect(asksReport('Allez voir et rendez compte.')).toBe('Allez voir et rendez compte. Répondez dans « Équipe ».');
    expect(asksReport('Allez voir. Dites-moi tout dans « Équipe ».')).toBe('Allez voir. Dites-moi tout dans « Équipe ».');
    for (const [text, yes] of [['Allez observer la lisière', true], ['Partez en reconnaissance au nord', true], ['Tenez la lisière et renseignez', false], ['Appuyez Bravo', false]] as const) expect(isRecon(text), text).toBe(yes);
  });

  it('demande à l\'arrivée, relance ensuite, puis se tait', () => {
    expect(nudge(mission(), true, NOW + 10_000)).toBeNull();
    expect(nudge(mission(), true, NOW + MIN)).toBe('arrived');
    const there = mission({ arrivedAt: NOW, nudges: 1 });
    expect(nudge(there, true, NOW + MIN)).toBeNull();
    expect(nudge(there, true, NOW + 2 * MIN)).toBe('waiting');
    expect(nudge(mission(), false, NOW + 5 * MIN)).toBeNull();
    expect(nudge(mission(), false, NOW + 6 * MIN)).toBe('late');
    expect(nudge({ ...there, nudges: 3 }, true, NOW + 2 * MIN)).toBe('lost');
    expect(nudge({ ...there, nudges: 4 }, true, NOW + 9 * MIN)).toBeNull();
  });

  it('arrivée : près du poste donné, ou près de ce qu\'il faut regarder', () => {
    const s = state();
    s.live = { ...s.live!, members: [member(1)] };
    expect(isThere(mission(), s)).toBe(true);
    expect(isThere(mission({ goal: destination(CENTER, 0, 300) }), s)).toBe(false);
    expect(isThere(mission({ goal: destination(CENTER, 0, 300), target: destination(CENTER, 90, 100) }), s)).toBe(true);
  });

  it('distingue un accusé, une attente, une question et un compte rendu', () => {
    for (const [body, kind] of [
      ['Bien reçu', 'ack'], ['ok on y va', 'ack'], ['Reçu chef, en route', 'ack'], ['On est en place', 'arrived'], ['Sur place', 'arrived'], ['Attendez, on cherche', 'wait'], ['On voit encore rien', 'wait'],
      ['C\'est où exactement ?', 'question'], ['RAS', 'report'], ['Reçu, c\'est un campeur', 'report'], ['Rien ici, la lumière a disparu', 'report'], ['Contact, 3 ennemis dans la haie', 'report'],
    ] as const) expect(readAnswer(body), body).toBe(kind);
  });

  it('« c\'est où ? » : distance et azimut de ce qu\'il faut regarder, depuis celui qui demande', () => {
    const m = mission({ goal: destination(CENTER, 0, 300), target: destination(CENTER, 276, 200) });
    expect(answerText(m, 'question', 'Loup', 'team', null, CENTER)).toContain('à 200 m de Loup, azimut 276');
    expect(answerText(m, 'question', 'Loup', 'team', null)).not.toContain('azimut');
  });

  it('un ordre plus récent à la même unité met fin à l\'attente', () => {
    const o = (extra: object) => ({ id: uuid(901), kind: 'order', unitId: uuid(50), createdAt: new Date(NOW + MIN).toISOString(), ...extra }) as unknown as Order;
    expect(replaced(mission(), [o({})])).toBe(true);
    expect(replaced(mission(), [o({ unitId: null })])).toBe(true);
    expect(replaced(mission(), [o({ id: uuid(900) }), o({ unitId: uuid(51) }), o({ createdAt: new Date(NOW - MIN).toISOString() })])).toBe(false);
  });
});
