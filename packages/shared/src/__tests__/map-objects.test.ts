import { describe, expect, it } from 'vitest';
import { canEditObject, canSeeObject, createMapObjectSchema, type ObjectActor, type ObjectFacts } from '../index.js';

// Équipe A : section S > groupes G1, G2. Équipe B à part.
const units = [
  { id: 'S', parentId: null },
  { id: 'G1', parentId: 'S' },
  { id: 'G2', parentId: 'S' },
];
const member = (membershipId: string, unitId: string | null, level = 5, teamId = 'A'): ObjectActor => ({ kind: 'member', membershipId, teamId, unitId, level });
const obj = (over: Partial<ObjectFacts> = {}): ObjectFacts => ({
  shareScope: 'team',
  teamId: 'A',
  unitId: 'G1',
  recipientMembershipId: null,
  ownerMembershipId: 'owner',
  ownerLevel: 5,
  ...over,
});

describe('visibilité des marqueurs (§4.5)', () => {
  it('objets de l\'orga : toutes les équipes, une équipe, ou les orgas seulement ; jamais modifiables par un joueur', () => {
    const orgaObj = (over: Partial<ObjectFacts>) => obj({ ownerMembershipId: null, ownerLevel: null, unitId: null, ...over });
    expect(canSeeObject(member('y', null, 5, 'B'), orgaObj({ shareScope: 'all', teamId: null }), units)).toBe(true);
    expect(canSeeObject(member('y', null, 5, 'B'), orgaObj({ shareScope: 'team', teamId: 'A' }), units)).toBe(false);
    expect(canSeeObject(member('x', 'G1'), orgaObj({ shareScope: 'team', teamId: 'A' }), units)).toBe(true);
    expect(canSeeObject(member('x', 'G1'), orgaObj({ shareScope: 'self', teamId: null }), units)).toBe(false);
    expect(canEditObject(member('c', null, 1), orgaObj({ shareScope: 'all', teamId: null }), null, units)).toBe(false);
  });
  it('équipe : toute l\'équipe, jamais l\'adversaire', () => {
    expect(canSeeObject(member('x', 'G2'), obj(), units)).toBe(true);
    expect(canSeeObject(member('y', null, 5, 'B'), obj(), units)).toBe(false);
  });
  it('escouade : le groupe et ses sous-unités, pas le groupe voisin', () => {
    expect(canSeeObject(member('x', 'G1'), obj({ shareScope: 'unit' }), units)).toBe(true);
    expect(canSeeObject(member('x', 'G2'), obj({ shareScope: 'unit' }), units)).toBe(false);
    // Posé au niveau section : visible des groupes de la section.
    expect(canSeeObject(member('x', 'G2'), obj({ shareScope: 'unit', unitId: 'S' }), units)).toBe(true);
  });
  it('moi seul : personne d\'autre, sauf l\'orga', () => {
    expect(canSeeObject(member('x', 'G1'), obj({ shareScope: 'self' }), units)).toBe(false);
    expect(canSeeObject(member('owner', 'G1'), obj({ shareScope: 'self' }), units)).toBe(true);
    expect(canSeeObject({ kind: 'orga' }, obj({ shareScope: 'self' }), units)).toBe(true);
  });
  it('destinataire : lui seul', () => {
    const o = obj({ shareScope: 'player', recipientMembershipId: 'r' });
    expect(canSeeObject(member('r', 'G2'), o, units)).toBe(true);
    expect(canSeeObject(member('x', 'G1'), o, units)).toBe(false);
  });
});

describe('droits d\'édition (§4.5)', () => {
  it('le propriétaire modifie le sien, pas un égal', () => {
    expect(canEditObject(member('owner', 'G1'), obj(), 'G1', units)).toBe(true);
    expect(canEditObject(member('x', 'G1'), obj(), 'G1', units)).toBe(false);
  });
  it('le chef de groupe modifie ceux de son groupe, pas du groupe voisin', () => {
    expect(canEditObject(member('sl', 'G1', 4), obj(), 'G1', units)).toBe(true);
    expect(canEditObject(member('sl2', 'G2', 4), obj(), 'G1', units)).toBe(false);
  });
  it('le capitaine couvre sa section ; le commandant toute l\'équipe', () => {
    expect(canEditObject(member('cpt', 'S', 3), obj(), 'G1', units)).toBe(true);
    expect(canEditObject(member('cdt', null, 2), obj(), 'G1', units)).toBe(true);
  });
  it('un supérieur ne modifie pas ce qu\'il ne voit pas', () => {
    expect(canEditObject(member('cdt', null, 2), obj({ shareScope: 'self' }), 'G1', units)).toBe(false);
  });
  it('un gradé de l\'autre équipe ne peut rien', () => {
    expect(canEditObject(member('cdt', null, 2, 'B'), obj(), 'G1', units)).toBe(false);
  });
  it('l\'orga peut tout', () => {
    expect(canEditObject({ kind: 'orga' }, obj({ shareScope: 'self' }), 'G1', units)).toBe(true);
  });
});

describe('validation des objets', () => {
  const base = { id: '00000000-0000-4000-8000-000000000001', style: {} };
  it('un marqueur est un point', () => {
    expect(createMapObjectSchema.safeParse({ ...base, kind: 'marker', geometry: { type: 'Point', coordinates: [2, 47] } }).success).toBe(true);
    expect(createMapObjectSchema.safeParse({ ...base, kind: 'marker', geometry: { type: 'LineString', coordinates: [[2, 47], [2, 48]] } }).success).toBe(false);
  });
  it('un cercle exige un rayon', () => {
    expect(createMapObjectSchema.safeParse({ ...base, kind: 'circle', geometry: { type: 'Point', coordinates: [2, 47] } }).success).toBe(false);
    expect(createMapObjectSchema.safeParse({ ...base, kind: 'circle', style: { radius: 50 }, geometry: { type: 'Point', coordinates: [2, 47] } }).success).toBe(true);
  });
  it('partage à une personne : destinataire obligatoire', () => {
    const g = { type: 'Point', coordinates: [2, 47] };
    expect(createMapObjectSchema.safeParse({ ...base, kind: 'marker', geometry: g, shareScope: 'player' }).success).toBe(false);
  });
});
