import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { buildCatalog, parseIconFile } from './catalog';

describe('catalogue d\'icônes', () => {
  it('lit l\'affiliation dans le suffixe, même avec des espaces doubles', () => {
    expect(parseIconFile('infantry  inconnu.png')).toMatchObject({ key: 'infantry', affiliation: 'unknown' });
    expect(parseIconFile('infantry hostile.png')).toMatchObject({ key: 'infantry', affiliation: 'hostile' });
    expect(parseIconFile('infantry neutre.png')).toMatchObject({ key: 'infantry', affiliation: 'neutral' });
    expect(parseIconFile('infantry.png')).toMatchObject({ key: 'infantry', affiliation: 'friend' });
  });

  it('regroupe sans tenir compte de la casse ni des espaces en trop', () => {
    const cat = buildCatalog(['reco.png', 'Reco  inconnu.png', 'reco hostile.png', 'rearm refuel ressuply point .png']);
    const reco = cat.find((e) => e.key === 'reco');
    expect(reco?.files).toEqual({ friend: 'reco.png', unknown: 'Reco  inconnu.png', hostile: 'reco hostile.png' });
    expect(reco?.kind).toBe('unit');
    expect(cat.find((e) => e.key === 'rearm-refuel-ressuply-point')?.kind).toBe('control');
  });

  it('une icône sans variante est une mesure de coordination', () => {
    const [rally] = buildCatalog(['rally point.png']);
    expect(rally?.kind).toBe('control');
  });

  it('range les structures à part et écarte les dessins (motifs de trait)', () => {
    const cat = buildCatalog(['structure bunker.png', 'structure bunker hostile.png', 'dessin barbelés.png', 'dessin barbelés hostile.png']);
    expect(cat.find((e) => e.key === 'structure-bunker')?.kind).toBe('structure');
    expect(cat.find((e) => e.key === 'dessin-barbelés')?.kind).toBe('pattern');
  });

  it('les fichiers verts mal nommés rejoignent leur unité (pas de doublon vert)', () => {
    const cat = buildCatalog(['infantry motorized.png', 'motorized neutre.png', 'transportation.png', 'transport neutre.png']);
    expect(cat.map((e) => e.key)).toEqual(['infantry-motorized', 'transportation']);
    expect(cat[0]!.files.neutral).toBe('motorized neutre.png');
    expect(cat[1]!.files.neutral).toBe('transport neutre.png');
  });

  it('dans le vrai catalogue, chaque unité a son icône « ami »', () => {
    const files = readdirSync(new URL('../../../assets/icons', import.meta.url)).filter((f) => /\.(png|svg)$/i.test(f));
    const orphans = buildCatalog(files).filter((e) => e.kind !== 'pattern' && !e.files.friend).map((e) => e.key);
    expect(orphans).toEqual([]);
  });
});

describe('symboles ajoutés (D89)', () => {
  it('change l\'affiliation dans les deux formes de code SIDC', async () => {
    const { sidcFor } = await import('./generated');
    expect(sidcFor('SFGPEVAT---', 'hostile')).toBe('SHGPEVAT---');
    expect(sidcFor('SFGPEVAT---', 'unknown')).toBe('SUGPEVAT---');
    expect(sidcFor('10031000001304000000', 'hostile')).toBe('10061000001304000000');
    expect(sidcFor('10031000001304000000', 'neutral')).toBe('10041000001304000000');
  });

  it('symboles OTAN aux quatre affiliations, missions sans affiliation, tous rangés', async () => {
    const { generatedEntries, NATO_SYMBOLS } = await import('./generated');
    const gen = generatedEntries();
    expect(new Set(gen.map((e) => e.key)).size).toBe(gen.length);
    for (const e of gen.filter((x) => x.kind === 'unit')) expect(Object.keys(e.files).sort()).toEqual(['friend', 'hostile', 'neutral', 'unknown']);
    for (const e of gen.filter((x) => x.kind === 'mission')) expect(Object.keys(e.files)).toEqual(['friend']);
    expect(gen.every((e) => e.category !== null)).toBe(true);
    // Chaque code SIDC est reconnu par milsymbol (aucun symbole « invalide »).
    const ms = (await import('milsymbol')).default;
    for (const d of NATO_SYMBOLS) for (const a of ['friend', 'hostile', 'neutral', 'unknown'] as const) {
      const { sidcFor } = await import('./generated');
      expect(new ms.Symbol(sidcFor(d.sidc, a)).isValid(), `${d.key} ${a}`).toBe(true);
    }
  });

  it('range les fichiers fournis par onglet', () => {
    const cat = buildCatalog(['infantry.png', 'infantry hostile.png', 'rally point.png', 'structure bunker.png', 'structure bunker hostile.png', 'UAV.png', 'UAV hostile.png', 'dessin barbelés.png', 'dessin barbelés hostile.png']);
    const cat2 = Object.fromEntries(cat.map((e) => [e.key, e.category]));
    expect(cat2).toEqual({ infantry: 'units', 'rally-point': 'points', 'structure-bunker': 'bases', uav: 'equipment', 'dessin-barbelés': null });
  });
});
