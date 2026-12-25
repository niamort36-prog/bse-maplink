import type { LiveUnit } from '@bse/shared';
import { destination, type LonLat } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { percent, walk, type Effort } from '../fatigue';
import { employment, fatigueOf, reliefs } from '../forces';
import { buildSummary, Refs } from '../summary';
import { CENTER, member, NOW, state, uuid } from './helpers';

const MIN = 60_000;
/** Marche en ligne droite : `mps` mètres par seconde pendant `min` minutes, un point toutes les 5 s. */
function go(e: Effort | undefined, mps: number, min: number, o: { slope?: number; role?: 'mg' | 'rifleman'; playing?: boolean } = {}): Effort {
  const from = e?.p ?? CENTER;
  const start = e?.at ?? 0;
  let out = e;
  for (let s = 0; s <= min * 60; s += 5) {
    const p = destination(from, 90, mps * s);
    const heightAt = (q: LonLat) => ((q[0] - from[0]) / (destination(from, 90, 1000)[0] - from[0])) * 1000 * (o.slope ?? 0);
    out = walk(out, start + s * 1000, p, { heightAt, role: o.role ?? 'rifleman', accuracy: 5, playing: o.playing ?? true });
  }
  return out!;
}
const pct = (e: Effort) => percent(e, e.at);

describe('fatigue théorique', () => {
  it('monte avec la distance, la pente, la course et la charge', () => {
    const flat = pct(go(undefined, 1.2, 60));
    expect(flat).toBeGreaterThan(33);
    expect(flat).toBeLessThan(38);
    expect(pct(go(undefined, 1.2, 60, { slope: 0.1 }))).toBeGreaterThan(flat * 1.8);
    expect(pct(go(undefined, 1.2, 60, { slope: -0.1 }))).toBe(flat);
    expect(pct(go(undefined, 3, 20))).toBeGreaterThan(pct(go(undefined, 1, 60)) * 1.8);
    expect(pct(go(undefined, 1.2, 60, { role: 'mg' }))).toBeGreaterThan(flat * 1.2);
  });

  it('ne compte ni véhicule, ni marche hors du jeu, ni bruit du GPS', () => {
    expect(pct(go(undefined, 14, 10))).toBe(0);
    expect(pct(go(undefined, 1.2, 60, { playing: false }))).toBe(0);
    let e: Effort | undefined;
    for (let s = 0; s < 3600; s += 5) e = walk(e, s * 1000, destination(CENTER, (s * 37) % 360, 8), { heightAt: () => null, role: 'rifleman', accuracy: 10, playing: true });
    expect(pct(e!)).toBe(0);
  });

  it('baisse au repos, même si le téléphone n\'envoie plus rien, et survit à un redémarrage', () => {
    const e = go(undefined, 1.2, 60);
    expect(percent(e, e.at + 30 * MIN)).toBeLessThan(pct(e) - 30);
    expect(percent(e, e.at + 300 * MIN)).toBe(0);
    const back = walk({ ...e, p: null }, e.at + MIN, CENTER, { heightAt: () => null, role: 'rifleman', playing: true });
    expect(pct(back)).toBe(pct(e));
  });

  const camp = (levels: number[], symbols: string[] = []) => {
    const s = state();
    const base = s.live!.units[0]!;
    const units: LiveUnit[] = levels.map((_, i) => ({ ...base, id: uuid(50 + i), name: ['Alpha', 'Bravo', 'Charlie'][i]!, leaderMembershipId: null, symbol: symbols[i] ?? 'infantry' }));
    const members = levels.flatMap((_, i) => [1, 2, 3].map((n) => member(i * 10 + n, { unitId: uuid(50 + i) })));
    s.live = { ...s.live!, units, members };
    s.fatigue = Object.fromEntries(members.map((m) => [m.membershipId, levels[Number(m.unitId!.slice(-2)) - 50]!]));
    return s;
  };

  it('fait relever l\'unité fatiguée par la plus fraîche, et le dit dans le résumé', () => {
    const s = camp([72, 30, 10]);
    expect(fatigueOf(s, uuid(50))).toBe(72);
    expect(reliefs(s, NOW).map((r) => r.text)).toEqual([expect.stringMatching(/^Alpha est fatiguée \(72 %\).*ordre à Charlie \(10 %\)/)]);
    expect(employment(s, NOW)[0]).toContain('Alpha est fatiguée');
    expect(buildSummary(s, { source: null, areas: [] }, new Refs(), new Map(), NOW).text).toContain('fatigue estimée 72 % (FATIGUÉS)');
    // Une reco ne prend la place que s'il n'y a personne d'autre ; une relève à peine plus fraîche ne sert à rien.
    expect(reliefs(camp([72, 30, 10], ['infantry', 'infantry', 'recon']), NOW)[0]!.text).toContain('ordre à Bravo');
    expect(reliefs(camp([62, 50, 55]), NOW)[0]!.text).toContain('repos sur place');
    expect(reliefs(camp([50, 10, 10]), NOW)).toEqual([]);
    // Deux unités fatiguées, une seule fraîche : elle ne relève que la plus fatiguée.
    expect(reliefs(camp([70, 80, 5]), NOW).map((r) => /ordre à (\w+) \(/.exec(r.text)?.[1])).toEqual(['Charlie', undefined]);
  });
});
