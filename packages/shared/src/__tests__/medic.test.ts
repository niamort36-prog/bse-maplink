import { describe, expect, it } from 'vitest';
import { MEDIC_RETURN_PARAM, medicLinkOf, medicOpenUrl, medicReturnOf } from '../index.js';

describe('connecteur BSE Médical (D103)', () => {
  it('adresse d\'ouverture : partie, équipe, nom et retour encodés', () => {
    const u = new URL(medicOpenUrl('https://medic.example/index.html', { code: 'TM32-ALPHA', medicTeamId: 'blue', name: 'Viper & co', returnUrl: 'https://maplink.example/play?x=1' }));
    expect(u.origin + u.pathname).toBe('https://medic.example/index.html');
    expect(Object.fromEntries(u.searchParams)).toEqual({ maplink: '1', join: 'TM32-ALPHA', fb: '1', team: 'blue', name: 'Viper & co', ret: 'https://maplink.example/play?x=1' });
  });

  it('retour : tirage lu, chaînes bornées ; sans tirage ou illisible → null', () => {
    const q = (v: unknown) => `?${MEDIC_RETURN_PARAM}=${encodeURIComponent(typeof v === 'string' ? v : JSON.stringify(v))}`;
    expect(medicReturnOf(q({ drawn: true, card: 'Plaie au bras', severity: 'Légère', source: 'bille', extra: 1 }))).toEqual({ card: 'Plaie au bras', severity: 'Légère', source: 'bille' });
    expect(medicReturnOf(q({ drawn: true, card: 'x'.repeat(200), severity: 3 }))).toEqual({ card: 'x'.repeat(80), severity: '', source: '' });
    expect(medicReturnOf(q({ drawn: false }))).toBeNull();
    expect(medicReturnOf(q('{pas du json'))).toBeNull();
    expect(medicReturnOf('?autre=1')).toBeNull();
  });

  it('liaison illisible → liaison coupée', () => {
    expect(medicLinkOf({ enabled: true, code: 'a/b' })).toEqual({ enabled: false, code: '', teams: {}, showWhileTreating: false });
    expect(medicLinkOf({ enabled: true, code: 'TM32-A', teams: { '00000000-0000-4000-8000-000000000001': 'red' } }).teams).toEqual({ '00000000-0000-4000-8000-000000000001': 'red' });
  });
});
