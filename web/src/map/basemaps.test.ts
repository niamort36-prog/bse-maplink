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

  it("relief 3D : source d'altitude terrarium ajoutée au fond, posée par setTerrain et non dans le style (D69)", () => {
    const flat = basemapStyle('ign-ortho');
    expect(flat.sources['terrain-dem']).toBeUndefined();
    const relief = basemapStyle('ign-ortho', false, true);
    expect(relief.sources['terrain-dem']).toMatchObject({ type: 'raster-dem', encoding: 'terrarium', maxzoom: 15 });
    expect(relief.terrain).toBeUndefined();
    expect(relief.sources['basemap-ortho']).toBeDefined();
    // App iPhone : l'altitude passe aussi par le protocole hors ligne.
    expect(JSON.stringify(basemapStyle('ign-plan', true, true).sources['terrain-dem'])).toContain('bsetile://s3.amazonaws.com/elevation-tiles-prod/');
  });

  it('relief en couleur : au-dessus du fond, six couleurs entre les deux altitudes (D167)', () => {
    expect(basemapStyle('ign-plan').layers.some((l) => l.type === 'color-relief')).toBe(false);
    const layer = basemapStyle('ign-plan', false, false, [100, 200]).layers.at(-1)!;
    expect(layer.type).toBe('color-relief');
    const stops = (layer.paint as Record<string, unknown[]>)['color-relief-color']!.slice(3).filter((v) => typeof v === 'number');
    expect(stops).toEqual([100, 120, 140, 160, 180, 200]);
  });
});
