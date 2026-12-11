import { describe, expect, it } from 'vitest';
import { BASEMAP_IDS } from '@bse/shared';
import { BASEMAPS, basemapStyle } from './basemaps';

describe('fonds de carte (§4.2)', () => {
  it('chaque identifiant partagé a un fond déclaré', () => {
    expect(BASEMAPS.map((b) => b.id).sort()).toEqual([...BASEMAP_IDS].sort());
  });

  it('les tuiles IGN utilisent les identifiants vérifiés', () => {
    const plan = JSON.stringify(basemapStyle('ign-plan'));
    expect(plan).toContain('LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2');
    expect(plan).toContain('TILEMATRIXSET=PM_0_19');
    expect(JSON.stringify(basemapStyle('ign-ortho'))).toContain('FORMAT=image/jpeg');
  });

  it('le relief superpose l\'ombrage au plan, limité au zoom 15', () => {
    const style = basemapStyle('ign-relief');
    expect(style.layers.map((l) => l.id)).toEqual(['background', 'basemap-plan', 'basemap-shadow']);
    expect(style.sources['basemap-shadow']).toMatchObject({ maxzoom: 15 });
  });
});
