import { describe, expect, it } from 'vitest';
import { circleRing, distanceMeters, toCot, toGeoJson, toGpx, toKml, toKmlMap, zonesFromGeoJson, type MapOverlay, zoneInputSchema, type LiveMember, type MapObject, type Zone } from '../index.js';

const zone: Zone = {
  id: '00000000-0000-4000-8000-000000000001',
  gameId: '00000000-0000-4000-8000-000000000000',
  name: 'Village <nord>',
  shape: 'circle',
  type: 'objective',
  geometry: { type: 'Point', coordinates: [2.25, 47.28] },
  style: { color: '#F5A623', fillOpacity: 0.2, width: 2, dashed: false, iconKey: null, radius: 100 },
  visibility: { mode: 'all', teamIds: [] },
  triggers: [],
  createdAt: '2026-12-11T10:00:00.000Z',
  updatedAt: '2026-12-11T10:00:00.000Z',
};
const member: LiveMember = {
  membershipId: '00000000-0000-4000-8000-000000000002',
  nickname: 'Falcon',
  callsign: 'ALPHA-1',
  individualRole: 'leader',
  level: 4,
  teamId: 'team-blue',
  unitId: null,
  status: 'alive',
  online: true,
  position: { lon: 2.251, lat: 47.281, accuracy: 6, heading: null, recordedAt: '2026-12-11T10:05:00.000Z' },
};
const marker = {
  id: '00000000-0000-4000-8000-000000000003',
  kind: 'marker',
  geometry: { type: 'Point', coordinates: [2.252, 47.282] },
  style: { color: '#ff0000', iconKey: 'enemy', radius: null },
  label: 'Sniper',
  comment: 'Toit & clocher',
  teamId: 'team-blue',
  ownerName: 'Falcon',
  updatedAt: '2026-12-11T10:06:00.000Z',
} as unknown as MapObject;
const teams = [
  { id: 'team-blue', name: 'Faucons', color: '#2255ff' },
  { id: 'team-red', name: 'Vipères', color: '#ff2222' },
];
const track = { membershipId: member.membershipId, name: 'ALPHA-1', teamName: 'Faucons', points: [{ lon: 2.25, lat: 47.28, at: '2026-12-11T10:00:00Z' }, { lon: 2.251, lat: 47.281, at: '2026-12-11T10:01:00Z' }] };

describe('formats d\'échange (§10)', () => {
  it('cercle approché : tous les points au bon rayon, anneau fermé', () => {
    const ring = circleRing([2.25, 47.28], 100);
    expect(ring[0]).toEqual(ring.at(-1));
    for (const [lon, lat] of ring) expect(distanceMeters({ lon: 2.25, lat: 47.28 }, { lon: lon!, lat: lat! })).toBeCloseTo(100, 0);
  });

  it('GeoJSON : couches étiquetées, cercles en polygones, joueurs sans position ignorés', () => {
    const fc = toGeoJson({ zones: [zone], objects: [marker], members: [member, { ...member, membershipId: 'x', position: null }], teams, tracks: [track] });
    expect(fc.features.map((f) => f.properties['bse:layer'])).toEqual(['zone', 'object', 'member', 'track']);
    expect(fc.features[0]!.geometry.type).toBe('Polygon');
    expect(fc.features[1]!.properties).toMatchObject({ name: 'Sniper', team: 'Faucons', icon: 'enemy' });
    expect(fc.features[2]!.properties).toMatchObject({ name: 'ALPHA-1', team: 'Faucons' });
  });

  it('GPX et KML : XML valide, caractères échappés', () => {
    const gpx = toGpx('Op & test', [track]);
    expect(gpx).toContain('<trkpt lat="47.28" lon="2.25"><time>2026-12-11T10:00:00Z</time></trkpt>');
    expect(gpx).toContain('<name>Op &amp; test</name>');
    const kml = toKml('Op', { zones: [zone], tracks: [track] });
    expect(kml).toContain('<name>Village &lt;nord&gt;</name>');
    expect(kml).toContain('<Polygon>');
    expect(kml).toContain('<color>ff23a6f5</color>'); // #F5A623 → aabbggrr
  });

  it('CoT : amis et hostiles selon la perspective, neutres sans perspective', () => {
    const now = new Date('2026-12-11T10:10:00Z');
    const red = { ...member, membershipId: 'r1', teamId: 'team-red', callsign: 'VIPERE-1' };
    const cot = toCot({ members: [member, red], objects: [marker], teams }, 'team-blue', now);
    expect(cot).toContain('uid="BSE-00000000-0000-4000-8000-000000000002" type="a-f-G-U-C"');
    expect(cot).toContain('uid="BSE-r1" type="a-h-G-U-C"');
    expect(cot).toContain('<__group name="Faucons"');
    expect(cot).toContain('type="b-m-p-s-m"');
    expect(cot).toContain('Toit &amp; clocher');
    expect(cot).toContain('stale="2026-12-11T10:15:00.000Z"');
    expect(toCot({ members: [member] }, null, now)).toContain('type="a-n-G-U-C"');
  });

  it('import GeoJSON : polygones et lignes deviennent des zones valides, le reste est compté', () => {
    const { zones, skipped } = zonesFromGeoJson({
      features: [
        { geometry: { type: 'Polygon', coordinates: [[[2, 47], [2.1, 47], [2.1, 47.1], [2, 47]]] }, properties: { name: 'Base', stroke: '#00ff00' } },
        { geometry: { type: 'LineString', coordinates: [[2, 47], [2.2, 47.2]] }, properties: {} },
        { geometry: { type: 'Point', coordinates: [2, 47] }, properties: {} },
        { geometry: null, properties: {} },
      ],
    });
    expect(zones.map((z) => [z.name, z.shape, z.style?.color])).toEqual([
      ['Base', 'polygon', '#00ff00'],
      ['Zone 2', 'line', '#FFD24D'],
    ]);
    expect(skipped).toBe(2);
    for (const z of zones) expect(zoneInputSchema.safeParse(z).success).toBe(true);
  });

  it('KML de la carte (KMZ, D102) : dossiers, icône gardée, image calée entière, échappements', () => {
    const line = { ...marker, id: 'l', kind: 'line', label: 'Axe', comment: '', geometry: { type: 'LineString', coordinates: [[2.25, 47.28], [2.26, 47.29]] }, style: { ...marker.style, color: '#00ff00', width: 4, fill: false, fillOpacity: 0.2 } } as unknown as MapObject;
    const overlay = {
      id: '00000000-0000-4000-8000-000000000009', name: 'Plan', mime: 'image/png', imageWidth: 200, imageHeight: 100,
      center: [2.25, 47.28], widthM: 50, rotation: 0, crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, opacity: 0.5,
      visibility: 'all', teamId: null, order: 0, updatedAt: '',
    } as MapOverlay;
    const kml = toKmlMap('Partie <test>', { zones: [zone], objects: [{ ...marker, style: { ...marker.style, affiliation: 'hostile', width: 3, fill: false, fillOpacity: 0.2 } } as MapObject, line], overlays: [{ overlay, href: 'files/plan.png' }], teams });
    expect(kml).toContain('<name>Partie &lt;test&gt;</name>');
    expect(kml.indexOf('<name>Images</name>')).toBeLessThan(kml.indexOf('<name>Marqueurs</name>'));
    expect(kml).toContain('<Data name="bse:icon"><value>enemy</value></Data>');
    expect(kml).toContain('<Data name="bse:affiliation"><value>hostile</value></Data>');
    expect(kml).toContain('<description>Toit &amp; clocher</description>');
    expect(kml).toContain('<color>ff00ff00</color><width>4</width>');
    expect(kml).toContain('<color>80ffffff</color><Icon><href>files/plan.png</href></Icon>');
    // Recadrée sur sa moitié droite (50 m) : l'image entière fait 100 m, décalée de 25 m vers l'ouest.
    const quad = /<coordinates>([^<]+)<\/coordinates><\/gx:LatLonQuad>/.exec(kml)![1]!.split(' ').map((c) => c.split(',').map(Number));
    const west = quad[0]![0]!;
    const east = quad[1]![0]!;
    expect((east - west) * 111_320 * Math.cos((47.28 * Math.PI) / 180)).toBeCloseTo(100, 0);
    expect((east + west) / 2).toBeLessThan(2.25);
  });
});
