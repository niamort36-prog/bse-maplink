import { describe, expect, it } from 'vitest';
import { effectiveEconomy } from './economy';

describe('économie batterie (§7)', () => {
  it('choisie à la main : toujours active', () => {
    expect(effectiveEconomy({ economy: true, economyAuto: false }, null)).toEqual({ on: true, auto: false });
  });
  it('automatique sous 20 %, sauf au chargeur ou si le joueur l\'a désactivée', () => {
    const s = { economy: false, economyAuto: true };
    expect(effectiveEconomy(s, { level: 0.15, charging: false })).toEqual({ on: true, auto: true });
    expect(effectiveEconomy(s, { level: 0.15, charging: true }).on).toBe(false);
    expect(effectiveEconomy(s, { level: 0.5, charging: false }).on).toBe(false);
    expect(effectiveEconomy({ economy: false, economyAuto: false }, { level: 0.1, charging: false }).on).toBe(false);
    // Navigateur sans API batterie : rien d'automatique.
    expect(effectiveEconomy(s, null).on).toBe(false);
  });
});
