import { describe, expect, it } from 'vitest';
import { forward } from 'mgrs';
import { degreeGrid, formatCoords, formatMgrs, fromUtm, gridSpacing, mgrsGrid, toUtm } from './coords';
import { measure } from './measure';
import { profileFrom, samplingFor } from './profile';

describe('UTM', () => {
  it('concorde avec la librairie mgrs au mètre près', () => {
    for (const [lon, lat] of [[2.3976, 47.0811], [-1.5536, 47.2184], [7.75, 48.58], [-73.98, 40.75], [151.2, -33.87]] as const) {
      const u = toUtm(lon, lat);
      const ref = forward([lon, lat], 5); // ex. 31TDN1234567890 : les 5+5 derniers chiffres = E et N modulo 100 km
      const digits = ref.slice(-10);
      expect(Math.abs((Math.floor(u.easting) % 100000) - Number(digits.slice(0, 5)))).toBeLessThanOrEqual(1);
      expect(Math.abs((Math.floor(u.northing) % 100000) - Number(digits.slice(5)))).toBeLessThanOrEqual(1);
    }
  });
  it('aller-retour sans perte (< 1 cm)', () => {
    const [lon, lat] = fromUtm(toUtm(2.3976, 47.0811));
    expect(Math.abs(lon - 2.3976)).toBeLessThan(1e-7);
    expect(Math.abs(lat - 47.0811)).toBeLessThan(1e-7);
  });
});

describe('formats', () => {
  it('MGRS groupé pour la lecture radio', () => {
    expect(formatMgrs(2.3976, 47.0811)).toMatch(/^31T [A-Z]{2} \d{5} \d{5}$/);
  });
  it('lat/long et UTM', () => {
    expect(formatCoords(2.3976, 47.0811, 'latlon')).toBe('47.08110°N 2.39760°E');
    expect(formatCoords(2.3976, 47.0811, 'dmm')).toBe("47°04.866'N 2°23.856'E");
    expect(formatCoords(2.3976, 47.0811, 'dms')).toBe('47°04\'51.96"N 2°23\'51.36"E');
    expect(formatCoords(-0.5, -0.99999999, 'dmm')).toBe("1°00.000'S 0°30.000'W");
    expect(formatCoords(2.3976, 47.0811, 'utm')).toMatch(/^31T \d{6}E \d{7}N$/);
  });
});

describe('grille MGRS', () => {
  it('lignes au kilomètre de près, rien de très loin', () => {
    expect(gridSpacing(14)).toBe(1000);
    expect(gridSpacing(10)).toBe(10000);
    expect(gridSpacing(6)).toBeNull();
  });
  it('les lignes tombent sur des multiples ronds du pas', () => {
    const lines = mgrsGrid({ west: 2.38, south: 47.07, east: 2.42, north: 47.09 }, 1000);
    expect(lines.length).toBeGreaterThan(4);
    const e = lines.find((l) => l.axis === 'easting')!;
    const u = toUtm(...e.coordinates[3]!, 31);
    expect(Math.abs(u.easting - Math.round(u.easting / 1000) * 1000)).toBeLessThan(0.01);
  });
  it('trop de lignes : on n\'en trace aucune', () => {
    expect(mgrsGrid({ west: 0, south: 40, east: 5, north: 50 }, 1000)).toEqual([]);
  });
});

describe('grille en degrés décimaux (D132)', () => {
  it('pas rond, étiquettes exactes, lignes dans la vue', () => {
    const b = { west: 1.387, south: 45.857, east: 1.398, north: 45.867 };
    const lines = degreeGrid(b, 15);
    expect(lines.filter((l) => l.axis === 'easting').map((l) => l.label)).toEqual(['1.388°E', '1.390°E', '1.392°E', '1.394°E', '1.396°E', '1.398°E']);
    expect(lines.filter((l) => l.axis === 'northing').map((l) => l.label)).toEqual(['45.858°N', '45.860°N', '45.862°N', '45.864°N', '45.866°N']);
  });
  it('jamais plus d\'une ligne tous les 90 px, à tout zoom', () => {
    for (let z = 5; z <= 20; z += 0.5) {
      const deg = (400 * 360) / (512 * 2 ** z);
      const v = degreeGrid({ west: -deg, south: 45, east: 0, north: 45 + deg / 2 }, z).filter((l) => l.axis === 'easting');
      expect(v.length).toBeGreaterThan(0);
      expect(v.length).toBeLessThanOrEqual(5);
      expect(new Set(v.map((l) => l.label)).size).toBe(v.length);
    }
  });
});

describe('mesure', () => {
  it('distances, total, azimuts en degrés et millièmes, virages', () => {
    // Plein est puis plein nord, ~1 km chacun.
    const m = measure([[2.4, 47.08], [2.4132, 47.08], [2.4132, 47.089]]);
    expect(m.segments[0]!.azimuth).toBeCloseTo(90, 0);
    expect(m.segments[0]!.mils).toBe(1600);
    expect(m.segments[1]!.azimuth).toBeCloseTo(0, 0);
    expect(m.turns[0]).toBeCloseTo(-90, 0);
    expect(m.total).toBeCloseTo(m.segments[0]!.distance + m.segments[1]!.distance, 6);
  });
});

describe('profil altimétrique', () => {
  it('dénivelés cumulés, points hors couverture ignorés', () => {
    const p = profileFrom([
      { lon: 2.39, lat: 47.08, z: 100 },
      { lon: 2.391, lat: 47.08, z: 120 },
      { lon: 2.392, lat: 47.08, z: -99999 },
      { lon: 2.393, lat: 47.08, z: 110 },
    ])!;
    expect(p.points).toHaveLength(3);
    expect(p.gain).toBe(20);
    expect(p.loss).toBe(10);
    expect(p.max).toBe(120);
    expect(p.points[2]!.d).toBeGreaterThan(200);
  });
  it('échantillonnage borné', () => {
    expect(samplingFor([[2.39, 47.08], [2.3901, 47.08]])).toBe(20);
    expect(samplingFor([[2.0, 47.0], [3.0, 47.0]])).toBe(200);
  });
});
