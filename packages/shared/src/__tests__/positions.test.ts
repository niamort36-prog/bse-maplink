import { describe, expect, it } from 'vitest';
import { BACKLOG_MAX_POINTS, cleanBacklog, pushBacklog, SEND_POLICY, shouldSendPosition } from '../positions.js';

describe('trace hors ligne (§7)', () => {
  const pt = (at: number, lon = 2.25, lat = 47.28) => ({ lon, lat, at, accuracy: 5, heading: null });
  const normal = SEND_POLICY.normal;

  it('la trace suit la cadence d\'envoi et reste plafonnée', () => {
    let b = pushBacklog([], pt(0), normal);
    b = pushBacklog(b, pt(1_000, 2.2501), normal); // trop tôt
    expect(b).toHaveLength(1);
    b = pushBacklog(b, pt(4_000, 2.2502), normal);
    expect(b).toHaveLength(2);
    let big: ReturnType<typeof pushBacklog> = [];
    for (let i = 0; i < BACKLOG_MAX_POINTS + 10; i++) big = pushBacklog(big, pt(i * 31_000), normal);
    expect(big).toHaveLength(BACKLOG_MAX_POINTS);
    expect(big[0]!.at).toBe(10 * 31_000);
  });

  it('le serveur ne garde que la fenêtre de la coupure, triée, sans saut ni doublon', () => {
    const now = 10_000_000;
    const after = { lon: 2.25, lat: 47.28, at: now - 60_000 };
    const kept = cleanBacklog(
      [
        pt(now - 30_000, 2.2502),
        pt(now - 90_000), // avant la dernière position connue
        pt(now + 5_000), // dans le futur
        pt(now - 29_500, 2.2503), // moins d'une seconde après le précédent
        pt(now - 20_000, 3.5), // téléportation
        pt(now - 40_000, 2.2501),
      ],
      after,
      now,
    );
    expect(kept.map((p) => p.at)).toEqual([now - 40_000, now - 30_000]);
  });
});

describe('envoi selon la précision du GPS (D109)', () => {
  const normal = SEND_POLICY.normal;
  const last = { lon: 2.25, lat: 47.28, at: 0 };
  // ≈ 8 m plus au nord.
  const moved = { lon: 2.25, lat: 47.28 + 8 / 111_320, at: 4_000 };

  it('un tremblement plus petit que la moitié de la précision ne part pas', () => {
    expect(shouldSendPosition(last, { ...moved, accuracy: 30 }, normal)).toBe(false);
    expect(shouldSendPosition(last, { ...moved, accuracy: 6 }, normal)).toBe(true);
    expect(shouldSendPosition(last, { ...moved, accuracy: null }, normal)).toBe(true);
  });
  it('le seuil tiré de la précision reste plafonné, et le battement part toujours', () => {
    const far = { lon: 2.25, lat: 47.28 + 25 / 111_320, at: 4_000 };
    expect(shouldSendPosition(last, { ...far, accuracy: 200 }, normal)).toBe(true);
    expect(shouldSendPosition(last, { ...last, at: normal.heartbeatMs, accuracy: 50 }, normal)).toBe(true);
  });
});
