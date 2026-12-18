import type { LiveMember } from './live.js';
import type { MapGeometry, MapObject } from './map-objects.js';
import type { Zone, ZoneInput } from './zones.js';
import { FULL_CROP, overlayCorners, recrop, type MapOverlay } from './overlay.js';

/**
 * Formats d'échange (§10) : GeoJSON (format pivot), GPX et KML pour les
 * tracés, CoT (Cursor on Target) pour ATAK / WinTAK. Tout est pur : les
 * routes d'export lisent la base puis appellent ces fonctions.
 */

/* ---------- Outils ---------- */

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
const R = 6_371_008.8;

/** Cercle approché par un polygone (GeoJSON n'a pas de cercle). Pur. */
export function circleRing([lon, lat]: [number, number], radius: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  const φ1 = (lat * Math.PI) / 180;
  const λ1 = (lon * Math.PI) / 180;
  const δ = radius / R;
  for (let i = 0; i <= steps; i++) {
    const θ = (2 * Math.PI * (i % steps)) / steps;
    const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
    const λ2 = λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
    ring.push([+((λ2 * 180) / Math.PI).toFixed(7), +((φ2 * 180) / Math.PI).toFixed(7)]);
  }
  return ring;
}

/** Géométrie GeoJSON d'un cercle, sinon la géométrie telle quelle. */
function exportGeometry(g: MapGeometry, radius: number | null | undefined): GeoJsonGeometry {
  if (g.type === 'Point' && radius && radius > 0) return { type: 'Polygon', coordinates: [circleRing(g.coordinates as [number, number], radius)] };
  return g as GeoJsonGeometry;
}

/* ---------- GeoJSON ---------- */

export type GeoJsonGeometry =
  | { type: 'Point'; coordinates: number[] }
  | { type: 'LineString'; coordinates: number[][] }
  | { type: 'Polygon'; coordinates: number[][][] };
export interface GeoJsonFeature {
  type: 'Feature';
  id?: string;
  geometry: GeoJsonGeometry;
  properties: Record<string, unknown>;
}
export interface GeoJsonCollection {
  type: 'FeatureCollection';
  features: GeoJsonFeature[];
}

export interface Track {
  membershipId: string;
  name: string;
  teamName: string | null;
  points: Array<{ lon: number; lat: number; at: string; offline?: boolean }>;
}

export interface ExportInput {
  zones?: readonly Zone[];
  objects?: readonly MapObject[];
  members?: readonly LiveMember[];
  teams?: ReadonlyArray<{ id: string; name: string; color: string }>;
  tracks?: readonly Track[];
}

/**
 * Une partie en GeoJSON : chaque élément porte `bse:layer` (zone, object,
 * member, track) et ses propriétés, avec les conventions simplestyle
 * (stroke, fill) lues par la plupart des outils SIG. Pur.
 */
export function toGeoJson(input: ExportInput): GeoJsonCollection {
  const teamName = new Map((input.teams ?? []).map((t) => [t.id, t.name]));
  const features: GeoJsonFeature[] = [];
  for (const z of input.zones ?? []) {
    features.push({
      type: 'Feature',
      id: z.id,
      geometry: exportGeometry(z.geometry, z.shape === 'circle' ? z.style.radius : null),
      properties: { 'bse:layer': 'zone', name: z.name, shape: z.shape, zoneType: z.type, stroke: z.style.color, fill: z.style.color, 'fill-opacity': z.style.fillOpacity, updatedAt: z.updatedAt },
    });
  }
  for (const o of input.objects ?? []) {
    features.push({
      type: 'Feature',
      id: o.id,
      geometry: exportGeometry(o.geometry, o.kind === 'circle' ? o.style.radius : null),
      properties: {
        'bse:layer': 'object',
        kind: o.kind,
        name: o.label,
        comment: o.comment,
        icon: o.style.iconKey ?? null,
        stroke: o.style.color,
        team: o.teamId ? (teamName.get(o.teamId) ?? null) : null,
        author: o.ownerName,
        updatedAt: o.updatedAt,
      },
    });
  }
  for (const m of input.members ?? []) {
    if (!m.position) continue;
    features.push({
      type: 'Feature',
      id: m.membershipId,
      geometry: { type: 'Point', coordinates: [m.position.lon, m.position.lat] },
      properties: {
        'bse:layer': 'member',
        name: m.callsign || m.nickname,
        role: m.individualRole,
        status: m.status,
        team: m.teamId ? (teamName.get(m.teamId) ?? null) : null,
        accuracy: m.position.accuracy,
        recordedAt: m.position.recordedAt,
      },
    });
  }
  for (const t of input.tracks ?? []) {
    if (t.points.length < 2) continue;
    features.push({
      type: 'Feature',
      id: `track-${t.membershipId}`,
      geometry: { type: 'LineString', coordinates: t.points.map((p) => [p.lon, p.lat]) },
      properties: { 'bse:layer': 'track', name: t.name, team: t.teamName, times: t.points.map((p) => p.at) },
    });
  }
  return { type: 'FeatureCollection', features };
}

/* ---------- GPX ---------- */

/** Traces des joueurs en GPX 1.1 (une `trk` par joueur). Pur. */
export function toGpx(gameName: string, tracks: readonly Track[]): string {
  const trk = tracks
    .filter((t) => t.points.length > 0)
    .map(
      (t) =>
        `  <trk>\n    <name>${xml(t.name)}</name>${t.teamName ? `\n    <type>${xml(t.teamName)}</type>` : ''}\n    <trkseg>\n${t.points
          .map((p) => `      <trkpt lat="${p.lat}" lon="${p.lon}"><time>${p.at}</time></trkpt>`)
          .join('\n')}\n    </trkseg>\n  </trk>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="BSE MapLink" xmlns="http://www.topografix.com/GPX/1/1">\n  <metadata><name>${xml(gameName)}</name></metadata>\n${trk}\n</gpx>\n`;
}

/* ---------- KML ---------- */

/** #RRGGBB + opacité → aabbggrr (ordre KML). */
function kmlColor(hex: string, opacity = 1): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex) ?? [, 'ff', 'd2', '4d'];
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255)
    .toString(16)
    .padStart(2, '0');
  return `${a}${m[3]}${m[2]}${m[1]}`.toLowerCase();
}
const coords = (list: number[][]) => list.map(([lon, lat]) => `${lon},${lat}`).join(' ');

function kmlGeometry(g: GeoJsonGeometry): string {
  if (g.type === 'Point') return `<Point><coordinates>${g.coordinates[0]},${g.coordinates[1]}</coordinates></Point>`;
  if (g.type === 'LineString') return `<LineString><tessellate>1</tessellate><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
  return `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(g.coordinates[0]!)}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
}

/** Zones et traces en KML (Google Earth, ATAK accepte aussi le KML). Pur. */
export function toKml(gameName: string, input: ExportInput): string {
  const fc = toGeoJson({ zones: input.zones, tracks: input.tracks, teams: input.teams });
  const placemarks = fc.features
    .map((f) => {
      const p = f.properties;
      const color = String(p.stroke ?? '#FFD24D');
      const style = `<Style><LineStyle><color>${kmlColor(color)}</color><width>2</width></LineStyle><PolyStyle><color>${kmlColor(color, Number(p['fill-opacity'] ?? 0.2))}</color></PolyStyle></Style>`;
      return `    <Placemark><name>${xml(String(p.name ?? ''))}</name>${style}${kmlGeometry(f.geometry)}</Placemark>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n  <Document>\n    <name>${xml(gameName)}</name>\n${placemarks}\n  </Document>\n</kml>\n`;
}

/** Image superposée à emporter dans un KMZ : ses réglages et le chemin de son fichier dans l'archive. */
export interface KmzOverlay {
  overlay: MapOverlay;
  href: string;
}

/**
 * La carte d'une partie en KML pour un KMZ (D102) : dossiers Zones, Marqueurs, Dessins
 * et Images (GroundOverlay calé par ses quatre coins, image entière : le recadrage est
 * un réglage de l'app). Les marqueurs gardent leur icône et leur affiliation dans
 * `ExtendedData` (`bse:icon`, `bse:affiliation`), relus par l'import (D101). Pur.
 */
export function toKmlMap(gameName: string, input: { zones?: readonly Zone[]; objects?: readonly MapObject[]; overlays?: readonly KmzOverlay[]; teams?: ReadonlyArray<{ id: string; name: string }> }): string {
  const teamName = new Map((input.teams ?? []).map((t) => [t.id, t.name]));
  const desc = (s: string) => (s ? `<description>${xml(s)}</description>` : '');
  const style = (color: string, width: number, fill: boolean, fillOpacity: number) =>
    `<Style><IconStyle><color>${kmlColor(color)}</color></IconStyle><LineStyle><color>${kmlColor(color)}</color><width>${width}</width></LineStyle><PolyStyle><color>${kmlColor(color, fillOpacity)}</color><fill>${fill ? 1 : 0}</fill></PolyStyle></Style>`;
  const data = (pairs: Record<string, string | null | undefined>) => {
    const list = Object.entries(pairs).filter(([, v]) => v);
    return list.length ? `<ExtendedData>${list.map(([k, v]) => `<Data name="${k}"><value>${xml(v!)}</value></Data>`).join('')}</ExtendedData>` : '';
  };
  const folder = (name: string, items: string[]) => (items.length ? `    <Folder><name>${xml(name)}</name>\n${items.join('\n')}\n    </Folder>` : '');

  const zones = (input.zones ?? []).map((z) => {
    const g = exportGeometry(z.geometry, z.shape === 'circle' ? z.style.radius : null);
    return `      <Placemark><name>${xml(z.name)}</name>${style(z.style.color, z.style.width ?? 2, true, z.style.fillOpacity ?? 0.15)}${data({ 'bse:layer': 'zone', 'bse:type': z.type })}${kmlGeometry(g)}</Placemark>`;
  });
  const objects = (input.objects ?? []).filter((o) => o.kind !== 'photo');
  const placemark = (o: MapObject) => {
    const g = exportGeometry(o.geometry, o.kind === 'circle' ? o.style.radius : null);
    const team = o.teamId ? teamName.get(o.teamId) : null;
    return `      <Placemark><name>${xml(o.label)}</name>${desc(o.comment)}${style(o.style.color, o.style.width, o.style.fill, o.style.fillOpacity)}${data({
      'bse:layer': 'object',
      'bse:kind': o.kind,
      'bse:icon': o.kind === 'marker' ? o.style.iconKey : null,
      'bse:affiliation': o.kind === 'marker' ? o.style.affiliation : null,
      'bse:team': team,
    })}${kmlGeometry(g)}</Placemark>`;
  };
  const markers = objects.filter((o) => o.kind === 'marker').map(placemark);
  const drawings = objects.filter((o) => o.kind !== 'marker').map(placemark);
  const images = (input.overlays ?? []).map(({ overlay: o, href }) => {
    // Image entière : on défait le recadrage (même échelle, même rotation).
    const full = { ...o, ...recrop(o, FULL_CROP) };
    const [tl, tr, br, bl] = overlayCorners(full);
    return `      <GroundOverlay><name>${xml(o.name)}</name><color>${kmlColor('#FFFFFF', o.opacity)}</color><Icon><href>${xml(href)}</href></Icon><gx:LatLonQuad><coordinates>${coords([bl, br, tr, tl])}</coordinates></gx:LatLonQuad></GroundOverlay>`;
  });
  const body = [folder('Images', images), folder('Zones', zones), folder('Dessins', drawings), folder('Marqueurs', markers)].filter(Boolean).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">\n  <Document>\n    <name>${xml(gameName)}</name>\n${body}\n  </Document>\n</kml>\n`;
}

/* ---------- CoT (Cursor on Target) ---------- */

/**
 * Événements CoT (ATAK / WinTAK) : joueurs positionnés et marqueurs.
 * `perspective` = équipe « amie » ; les autres sont hostiles, et sans
 * perspective tout le monde est neutre. Pur.
 */
export function toCot(input: { members?: readonly LiveMember[]; objects?: readonly MapObject[]; teams?: ReadonlyArray<{ id: string; name: string }> }, perspective: string | null, now = new Date(), staleSec = 300): string {
  const teamName = new Map((input.teams ?? []).map((t) => [t.id, t.name]));
  const time = now.toISOString();
  const stale = new Date(now.getTime() + staleSec * 1000).toISOString();
  const affiliation = (teamId: string | null) => (perspective === null ? 'n' : teamId === perspective ? 'f' : 'h');
  const events: string[] = [];
  for (const m of input.members ?? []) {
    if (!m.position) continue;
    const callsign = m.callsign || m.nickname;
    events.push(
      `  <event version="2.0" uid="BSE-${m.membershipId}" type="a-${affiliation(m.teamId)}-G-U-C" how="m-g" time="${time}" start="${m.position.recordedAt}" stale="${stale}">` +
        `<point lat="${m.position.lat}" lon="${m.position.lon}" hae="9999999.0" ce="${m.position.accuracy ?? 9999999}" le="9999999.0"/>` +
        `<detail><contact callsign="${xml(callsign)}"/>${m.teamId ? `<__group name="${xml(teamName.get(m.teamId) ?? '')}" role="Team Member"/>` : ''}<remarks>${xml(m.individualRole)}</remarks></detail></event>`,
    );
  }
  for (const o of input.objects ?? []) {
    if (o.kind !== 'marker' || o.geometry.type !== 'Point') continue;
    const [lon, lat] = o.geometry.coordinates;
    events.push(
      `  <event version="2.0" uid="BSE-${o.id}" type="b-m-p-s-m" how="h-g-i-g-o" time="${time}" start="${o.updatedAt}" stale="${stale}">` +
        `<point lat="${lat}" lon="${lon}" hae="9999999.0" ce="9999999.0" le="9999999.0"/>` +
        `<detail><contact callsign="${xml(o.label || o.style.iconKey || 'Marqueur')}"/><remarks>${xml(o.comment)}</remarks></detail></event>`,
    );
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<events>\n${events.join('\n')}\n</events>\n`;
}

/* ---------- Import GeoJSON → zones ---------- */

export interface ImportResult {
  zones: ZoneInput[];
  skipped: number;
}

/**
 * Zones à créer depuis un GeoJSON (§10) : polygones et lignes ; les points
 * et les géométries multiples sont ignorés et comptés. Nom et couleur lus
 * dans `name` / `stroke` (simplestyle) quand ils existent. Pur.
 */
export function zonesFromGeoJson(fc: { features?: ReadonlyArray<{ geometry?: { type?: string; coordinates?: unknown } | null; properties?: Record<string, unknown> | null }> }, max = 200): ImportResult {
  const zones: ZoneInput[] = [];
  let skipped = 0;
  for (const [i, f] of (fc.features ?? []).entries()) {
    const g = f.geometry;
    const props = f.properties ?? {};
    const name = String(props.name ?? props.title ?? props.nom ?? `Zone ${i + 1}`).slice(0, 60) || `Zone ${i + 1}`;
    const stroke = typeof props.stroke === 'string' && /^#[0-9a-f]{6}$/i.test(props.stroke) ? props.stroke : '#FFD24D';
    const style = { color: stroke, fillOpacity: 0.15, width: 2, dashed: false, pattern: 'none' as const, fillPattern: 'solid' as const, iconKey: null, radius: null };
    if (zones.length >= max) {
      skipped++;
      continue;
    }
    if (g?.type === 'Polygon' && Array.isArray(g.coordinates) && Array.isArray(g.coordinates[0]) && (g.coordinates[0] as unknown[]).length >= 4) {
      zones.push({ name, shape: 'polygon', type: 'visual', geometry: { type: 'Polygon', coordinates: [(g.coordinates[0] as number[][]).map(([lon, lat]) => [lon!, lat!])] }, style });
    } else if (g?.type === 'LineString' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      zones.push({ name, shape: 'line', type: 'visual', geometry: { type: 'LineString', coordinates: (g.coordinates as number[][]).map(([lon, lat]) => [lon!, lat!]) }, style });
    } else skipped++;
  }
  return { zones, skipped };
}
