import { describe, expect, it } from 'vitest';
import { commandAdjustSchema, commandRulesOf, perkCost } from '../command.js';
import { LEVEL } from '../roles.js';

describe('économie de perks (D88)', () => {
  it('désactivée par défaut, prix et gains par défaut, commandant seul', () => {
    const r = commandRulesOf({});
    expect(r.enabled).toBe(false);
    expect(r.costs.satellite).toBe(60);
    expect(r.rewards.rushSector).toBe(30);
    expect(r.spendLevels).toEqual([LEVEL.commander]);
    expect(perkCost(r, 'drone')).toBeNull();
  });

  it('prix réglés par l\'orga, complétés pour les perks non réglés', () => {
    const r = commandRulesOf({ enabled: true, costs: { drone: 5 } });
    expect(perkCost(r, 'drone')).toBe(5);
    expect(perkCost(r, 'jammer')).toBe(20);
  });

  it('mouvement de l\'orga : jamais 0', () => {
    const teamId = '11111111-1111-4111-8111-111111111111';
    expect(commandAdjustSchema.safeParse({ teamId, delta: 0 }).success).toBe(false);
    expect(commandAdjustSchema.parse({ teamId, delta: -15 })).toEqual({ teamId, delta: -15, note: '' });
  });
});
