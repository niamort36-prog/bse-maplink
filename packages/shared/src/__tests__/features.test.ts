import { describe, expect, it } from 'vitest';
import { disabledFeaturesOf, profileOf } from '../index.js';

describe('profils d\'options (D95)', () => {
  it('reconnaît un profil quel que soit l\'ordre, sinon personnalisé', () => {
    expect(profileOf([])).toBe('complete');
    expect(profileOf(['route', 'bloodhound', 'lineOfSight'])).toBe('realistic');
    expect(profileOf(['route'])).toBeNull();
  });
  it('ignore une option inconnue ou un réglage absent', () => {
    expect(disabledFeaturesOf({ disabledFeatures: ['grid', 'inconnu'] })).toEqual(['grid']);
    expect(disabledFeaturesOf(null)).toEqual([]);
  });
});
