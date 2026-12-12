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
