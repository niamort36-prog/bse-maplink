import { describe, expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { buildImport, countByKind, kmlColor, overlayPlacementOf, parseKml, stripHtml, thin } from './kml';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>Opération fictive</name>
  <Style id="rouge"><LineStyle><color>ff0000ff</color><width>4</width></LineStyle><PolyStyle><color>4d0000ff</color></PolyStyle></Style>
  <StyleMap id="sm"><Pair><key>normal</key><styleUrl>#rouge</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#autre</styleUrl></Pair></StyleMap>
  <Folder><name>Objectifs</name>
    <Placemark><name>Tireur</name><ExtendedData><Data name="bse:icon"><value>sniper</value></Data><Data name="bse:affiliation"><value>hostile</value></Data></ExtendedData><Point><coordinates>1.2331,43.6341</coordinates></Point></Placemark>
    <Placemark><name>OBJ Alpha</name><description><![CDATA[<b>Bunker</b><br/>2 entrées]]></description><styleUrl>#sm</styleUrl><Point><coordinates>1.2330,43.6340,120</coordinates></Point></Placemark>
    <Folder><name>Limites</name>
      <Placemark><name>Secteur</name><styleUrl>#rouge</styleUrl><Polygon><outerBoundaryIs><LinearRing><coordinates>1.23,43.63 1.24,43.63 1.24,43.64 1.23,43.64</coordinates></LinearRing></outerBoundaryIs><innerBoundaryIs><LinearRing><coordinates>1.231,43.631 1.232,43.631 1.232,43.632 1.231,43.631</coordinates></LinearRing></innerBoundaryIs></Polygon></Placemark>
    </Folder>
  </Folder>
  <Placemark><name>Axe</name><Style><LineStyle><color>ff00ff00</color></LineStyle></Style><MultiGeometry><LineString><coordinates>1.23,43.63 1.24,43.64</coordinates></LineString><Point><coordinates>1.25,43.65</coordinates></Point></MultiGeometry></Placemark>
  <GroundOverlay><name>Plan</name><color>b3ffffff</color><Icon><href>files/plan.png</href></Icon><LatLonBox><north>43.635</north><south>43.633</south><east>1.235</east><west>1.231</west><rotation>30</rotation></LatLonBox></GroundOverlay>
  <GroundOverlay><name>Croquis</name><Icon><href>files/croquis.jpg</href></Icon><gx:LatLonQuad><coordinates>1.231,43.633 1.235,43.633 1.235,43.635 1.231,43.635</coordinates></gx:LatLonQuad></GroundOverlay>
  <NetworkLink><name>Lien</name></NetworkLink>
</Document></kml>`;

const doc = () => new DOMParser().parseFromString(KML, 'application/xml') as unknown as Document;

describe('import KML / KMZ (D101)', () => {
  it('couleurs KML (aabbggrr) et descriptions HTML', () => {
    expect(kmlColor('ff0000ff')).toEqual({ color: '#FF0000', opacity: 1 });
    expect(kmlColor('nimporte')).toBeNull();
    expect(stripHtml('<b>Bunker</b><br/>2 entrées &amp; un puits')).toBe('Bunker\n2 entrées & un puits');
  });

  it('repères, traits, surfaces, styles partagés ou en ligne, dossiers, images calées', () => {
    const d = parseKml(doc());
    expect(d.name).toBe('Opération fictive');
    expect(d.folders).toEqual(['Objectifs', 'Objectifs / Limites', '']);
    const [tireur, alpha, secteur, axe, point] = d.placemarks;
    expect(tireur!.data).toEqual({ 'bse:icon': 'sniper', 'bse:affiliation': 'hostile' });
    expect(alpha).toMatchObject({ kind: 'point', name: 'OBJ Alpha', description: 'Bunker\n2 entrées', folder: 'Objectifs', coordinates: [[1.233, 43.634]], style: { color: '#FF0000' } });
    expect(secteur).toMatchObject({ kind: 'polygon', folder: 'Objectifs / Limites', style: { color: '#FF0000', width: 4, fillColor: '#FF0000', fill: true } });
    expect(secteur!.coordinates).toHaveLength(5); // anneau refermé, trou ignoré
    expect(axe).toMatchObject({ kind: 'line', style: { color: '#00FF00' } });
    expect(point).toMatchObject({ kind: 'point', name: 'Axe' });
    expect(d.overlays.map((o) => o.name)).toEqual(['Plan', 'Croquis']);
    expect(d.overlays[0]).toMatchObject({ href: 'files/plan.png', opacity: 0.7, box: { rotation: 30 } });
    expect(d.skipped).toBe(1); // le lien réseau
  });

  it('images calées : centre, largeur, rotation (LatLonBox anti-horaire, quadrilatère)', () => {
    const [plan, croquis] = parseKml(doc()).overlays;
    const p = overlayPlacementOf(plan!);
    expect(p.center[0]).toBeCloseTo(1.233, 6);
    expect(p.widthM).toBeCloseTo(0.004 * 111_320 * Math.cos((43.634 * Math.PI) / 180), 3);
    expect(p.rotation).toBe(-30);
    const q = overlayPlacementOf(croquis!);
    expect(q.rotation).toBe(0);
    expect(q.widthM).toBeCloseTo(p.widthM, 3);
  });

  it('ce qui part à la partie selon les choix de l\'orga', () => {
    const d = parseKml(doc());
    let n = 0;
    const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    const all = new Set(d.folders);
    expect(countByKind(d, all)).toEqual({ points: 3, lines: 1, polygons: 1, images: 2 });
    const out = buildImport(d, { folders: all, polygonsAs: 'zones', linesAs: 'drawings', points: true, images: true, visibility: { mode: 'team', teamId: 'equipe' } }, id);
    expect(out.objects.map((o) => o.kind)).toEqual(['marker', 'marker', 'line', 'marker']);
    expect(out.objects[0]).toMatchObject({ label: 'Tireur', style: { iconKey: 'sniper', affiliation: 'hostile' } });
    expect(out.objects[1]).toMatchObject({ shareScope: 'team', teamId: 'equipe', label: 'OBJ Alpha', style: { iconKey: 'coordination-point', color: '#FF0000' } });
    expect(out.zones.features).toHaveLength(1);
    expect(out.zones.features[0]!.properties).toEqual({ name: 'Secteur', stroke: '#FF0000' });
    // Un dossier décoché, surfaces en dessins, orgas seulement, sans images.
    const some = buildImport(d, { folders: new Set(['Objectifs / Limites']), polygonsAs: 'drawings', linesAs: 'zones', points: false, images: false, visibility: { mode: 'orga' } }, id);
    expect(some.objects).toHaveLength(1);
    expect(some.objects[0]).toMatchObject({ kind: 'polygon', shareScope: 'self', style: { fill: true, fillOpacity: 0.3 } });
    expect(some.zones.features).toEqual([]);
    expect(some.images).toEqual([]);
  });

  it('un tracé trop long est allégé', () => {
    const pts = Array.from({ length: 1200 }, (_, i) => [i / 1000, 0] as [number, number]);
    const t = thin(pts, 500);
    expect(t).toHaveLength(500);
    expect(t[0]).toEqual(pts[0]);
    expect(t.at(-1)).toEqual(pts.at(-1));
  });
});
