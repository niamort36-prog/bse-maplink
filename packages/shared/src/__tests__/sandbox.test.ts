import { describe, expect, it } from 'vitest';
import { importable, planOf, planSchema, sandboxBlockedOf, sandboxCanDraw, sandboxCanEdit, type MapObject } from '../index.js';

const host = { membershipId: 'h', level: 2 };
const guest = { membershipId: 'g', level: 5 };
const icon = { kind: 'marker' as const, ownerMembershipId: 'h' };

describe('sandbox (D125)', () => {
  it('chacun dessine et modifie tout, sauf ce que l\'hôte bloque ; l\'hôte garde tout', () => {
    expect(sandboxCanDraw(5, 'line', [])).toBe(true);
    expect(sandboxCanDraw(5, 'line', ['drawings'])).toBe(false);
    expect(sandboxCanDraw(5, 'marker', ['drawings'])).toBe(true);
    expect(sandboxCanDraw(2, 'line', ['drawings'])).toBe(true);
    expect(sandboxCanEdit(guest, icon, [])).toBe(true);
    expect(sandboxCanEdit(guest, icon, ['editOthers'])).toBe(false);
    expect(sandboxCanEdit(guest, { ...icon, ownerMembershipId: 'g' }, ['editOthers'])).toBe(true);
    // Un type bloqué ne se modifie plus, même par son auteur : l'hôte peut figer le plan.
    expect(sandboxCanEdit(guest, { ...icon, ownerMembershipId: 'g' }, ['icons'])).toBe(false);
    expect(sandboxCanEdit(host, icon, ['icons', 'editOthers'])).toBe(true);
    expect(sandboxBlockedOf({ disabledFeatures: ['icons', 'inconnu'] })).toEqual(['icons']);
    expect(sandboxBlockedOf(null)).toEqual([]);
  });

  it('un plan garde les éléments du groupe, sans photo, sans note privée ni auteur', () => {
    const o = { id: 'x', kind: 'marker', geometry: { type: 'Point', coordinates: [1, 2] }, style: {}, label: 'PC', comment: '', shareScope: 'team', ownerName: 'Hawk' } as unknown as MapObject;
    const plan = planOf('Assaut', [o, { ...o, kind: 'photo' }, { ...o, shareScope: 'self' }], '2026-12-24T10:00:00.000Z');
    expect(plan.objects).toEqual([{ kind: 'marker', geometry: { type: 'Point', coordinates: [1, 2] }, style: {}, label: 'PC', comment: '' }]);
    expect(planSchema.parse(JSON.parse(JSON.stringify(plan)))).toEqual(plan);
    expect(planSchema.safeParse({ format: 'autre' }).success).toBe(false);
  });

  it('import dans la partie (D126) : ni photo ni élément privé, et ce qui y est déjà est signalé', () => {
    const o = { id: 'x', kind: 'marker', geometry: { type: 'Point', coordinates: [1, 2] }, style: {}, label: 'PC', comment: '', shareScope: 'team' } as unknown as MapObject;
    const moved = { ...o, id: 'y', geometry: { type: 'Point', coordinates: [1, 3] } } as MapObject;
    const list = importable([o, moved, { ...o, kind: 'photo' }, { ...o, shareScope: 'self' }], [{ ...o, id: 'z' }]);
    expect(list.map((i) => [i.object.id, i.already])).toEqual([['x', true], ['y', false]]);
  });
});
