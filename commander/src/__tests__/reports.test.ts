import type { LiveUnit } from '@bse/shared';
import { bearing, distance } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { instructions, readReport, scout, symbolOf, type Report } from '../reports';
import { buildSummary, Refs } from '../summary';
import { ago, CENTER, member, message, NOW, state, uuid } from './helpers';

const loup = member(1, { callsign: 'Loup' });
const read = (body: string, before: Report[] = [], sender = loup) => readReport({ ...message(1, body), senderMembershipId: sender.membershipId }, sender, before, NOW);

describe('signalements des joueurs', () => {
  it('« je vois une lumière à 300m azimuts 276 » : le point part de la position du joueur', () => {
    for (const body of ['je vois une lumière à 300m azimuts 276', 'Vautour, lumière, 300 mètres, azimut 276 !', 'Il y a une lumière à 0,3 km au 276', 'je vois une lampe à 300 m, 276°']) {
      const r = read(body)!;
      expect(r, body).toMatchObject({ distanceM: 300, bearingDeg: 276, hostile: false, by: 'Loup' });
      expect(Math.round(distance(CENTER, r.p!)), body).toBe(300);
      expect(Math.round(bearing(CENTER, r.p!)), body).toBe(276);
    }
    expect(read('J\'entends du bruit à 150 m au nord-ouest')).toMatchObject({ what: 'Bruit', bearingDeg: 315, distanceM: 150 });
    expect(read('Contact ennemi à 200m azimut 90')).toMatchObject({ what: 'Contact', hostile: true });
  });

  it('ne prend pas pour un signalement une question, une négation ou une manœuvre', () => {
    for (const body of ['Tu vois une lumière ?', 'Je ne vois pas de lumière', 'Aucun bruit à 300 m azimut 20', 'On fait mouvement vers le nord', 'Bien reçu', 'On est à 300 m azimut 276']) expect(read(body), body).toBeNull();
  });

  it('sans distance, sans azimut ou sans position récente : pas de point, et ce qui manque se complète', () => {
    const half = read('Je vois une lumière au nord')!;
    expect(half).toMatchObject({ bearingDeg: 0, distanceM: null, p: null });
    expect(read('300 m', [half])).toMatchObject({ what: 'Lumière', bearingDeg: 0, distanceM: 300, p: expect.any(Array) as unknown });
    // La distance part d'un autre lieu que le joueur.
    expect(read('Je vois une lumière à 300 m de la ferme')).toMatchObject({ distanceM: null, p: null });
    const old = member(1, { callsign: 'Loup', position: { ...loup.position!, recordedAt: ago(10) } });
    expect(read('je vois une lumière à 300m azimut 276', [], old)).toMatchObject({ distanceM: 300, p: null });
    expect(instructions(half, null, null, null, 'dm')).toMatch(/Une seule action[^]*"dm" à Loup[^]*vous manque la distance/);
  });

  it('envoie voir la reco, sinon la plus proche, jamais une unité fatiguée ni celle qui regarde déjà', () => {
    const s = state();
    const unit = (n: number, name: string, symbol = 'infantry'): LiveUnit => ({ ...s.live!.units[0]!, id: uuid(n), name, symbol, leaderMembershipId: null });
    s.live = { ...s.live!, units: [unit(50, 'Alpha'), unit(51, 'Bravo'), unit(52, 'Delta', 'recon')], members: [loup, member(2, { unitId: uuid(51) }), member(3, { unitId: uuid(52) })] };
    const r = read('je vois une lumière à 300m azimut 276')!;
    expect(scout(s, r, NOW)?.name).toBe('Delta');
    s.fatigue = { [uuid(103)]: 80 };
    expect(scout(s, r, NOW)?.name).toBe('Bravo');
    s.live.units = s.live.units.slice(0, 1);
    expect(scout(s, r, NOW)?.name).toBe('Alpha');
    const refs = new Refs();
    const { text, places } = buildSummary({ ...s, reports: [r] }, { source: null, areas: [] }, refs, new Map(), NOW);
    expect(text).toContain('S1 Lumière, par Loup il y a 0 s, à 300 m de lui (azimut 276°)');
    expect(places.get('S1')).toEqual(r.p);
  });
});

describe('ennemi confirmé après coup', () => {
  const before = [read('je vois une lumière à 300 m, azimut 276')!];
  it('reprend le point déjà signalé, en hostile', () => {
    for (const body of ['Possible opfor sur lumière, deux silhouettes qui évoluent', 'Les deux silhouettes sont identifiées, ce sont des ennemis, on engage ?', 'Confirmé, ils sont armés', 'Ils portent des répliques']) {
      expect(read(body, before), body).toMatchObject({ what: 'Contact', hostile: true, p: before[0]!.p });
    }
  });
  it('mais pas sur une question, une négation ou un autre joueur', () => {
    for (const body of ['Est-ce que ce sont des ennemis ?', 'Ce ne sont pas des ennemis', 'Je ne vois pas s\'ils sont armés']) expect(read(body, before), body).toBeNull();
    expect(read('Ce sont des ennemis', before, member(2, { callsign: 'Autre' }))).toBeNull();
  });
});

describe('symbole APP-6', () => {
  it('suit ce que le joueur décrit', () => {
    const icon = (b: string) => symbolOf(b)?.icon ?? null;
    expect(icon('Deux silhouettes qui évoluent')).toBe('infantry');
    expect(icon('Un homme avec un holster, impossible d\'identifier l\'équipe')).toBe('infantry');
    expect(icon('Deux personnes dans un pickup')).toBe('infantry-motorized');
    expect(icon('Un pickup stationné')).toBe('transportation');
    expect(icon('Un sniper au grenier')).toBe('sniper');
    expect(icon('Une lumière clignotante')).toBeNull();
    expect(icon('Je ne vois personne')).toBeNull();
    expect(symbolOf('Ils sont armés')?.armed).toBe(true);
  });
});

describe('personnes et véhicules signalés', () => {
  it('sont situés, même sans « je vois »', () => {
    for (const body of ['Vautour, deux personnes dans un pickup à 50 m, azimut 14', 'Azimut 180 a 150m deux personnes marchent dans le champs']) {
      expect(read(body)?.p, body).toBeTruthy();
    }
  });
});
