import { describe, expect, it } from 'vitest';
import { basemapStyle, getBasemap } from '../map/basemaps';
import { bboxOf, countTiles, isTileRequest, networkUrl, offlineUrls, tileOf, tilesForBbox, tileSourceUrl, type Bbox } from './tiles';

describe('tuiles hors ligne (§7)', () => {
  it('tuile d\'un point : valeurs de référence Web Mercator', () => {
    expect(tileOf(0, 0, 1)).toEqual({ x: 1, y: 1 });
    // Paris, zoom 10 : tuile 518/352 (référence OSM).
    expect(tileOf(2.3522, 48.8566, 10)).toEqual({ x: 518, y: 352 });
  });

  it('le décompte correspond à l\'énumération et grossit par 4 à chaque zoom', () => {
    const bbox: Bbox = [2.24, 47.27, 2.26, 47.29];
    const tiles = tilesForBbox(bbox, 12, 17);
    expect(tiles).toHaveLength(countTiles(bbox, 12, 17));
    const at = (z: number) => tiles.filter((t) => t.z === z).length;
    expect(at(17)).toBeGreaterThan(at(16) * 2);
  });

  it('emprise d\'un anneau', () => {
    expect(bboxOf([[2, 47], [3, 47], [3, 48], [2, 48], [2, 47]])).toEqual([2, 47, 3, 48]);
  });

  it('chaque couche s\'arrête à son zoom max ; OSM n\'est jamais téléchargé', () => {
    const bbox: Bbox = [2.24, 47.27, 2.26, 47.29];
    const relief = offlineUrls(getBasemap('ign-relief'), bbox, 14, 17);
    expect(relief.some((u) => u.includes('SHADOW') && u.includes('TILEMATRIX=16'))).toBe(false);
    expect(relief.some((u) => u.includes('PLANIGNV2') && u.includes('TILEMATRIX=17'))).toBe(true);
    expect(offlineUrls(getBasemap('osm'), bbox, 14, 17)).toEqual([]);
  });

  it('le service worker ne met en cache que les tuiles', () => {
    expect(isTileRequest(new URL('https://data.geopf.fr/wmts?SERVICE=WMTS'))).toBe(true);
    expect(isTileRequest(new URL('https://data.geopf.fr/altimetrie/1.0/calcul'))).toBe(false);
    expect(isTileRequest(new URL('http://localhost:3000/api/v1/me'))).toBe(false);
    expect(isTileRequest(new URL('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/2072/1409.png'))).toBe(true);
    expect(isTileRequest(new URL('https://s3.amazonaws.com/autre-seau/x.png'))).toBe(false);
  });

  it("protocole de l'app iPhone : l'adresse réseau (clé de cache) se retrouve à l'identique (D67)", () => {
    const osm = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    expect(tileSourceUrl(osm, false)).toBe(osm);
    const via = tileSourceUrl(osm, true);
    expect(via).toBe('bsetile://tile.openstreetmap.org/{z}/{x}/{y}.png');
    expect(networkUrl(via)).toBe(osm);
    expect(networkUrl(osm)).toBe(osm);
    const sources = Object.values(basemapStyle('ign-relief', true).sources) as Array<{ tiles: string[] }>;
    expect(sources.length).toBeGreaterThan(1);
    for (const src of sources) expect(src.tiles[0]).toMatch(/^bsetile:\/\/data\.geopf\.fr\/wmts\?/);
  });
});
