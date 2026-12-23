import type { CreateMapObject, LonLat, OverlayPlacement } from '@bse/shared';

/*
 * Import de données cartographiques KML / KMZ (D101), sur le modèle de map.army :
 * repères, traits et surfaces (avec leurs couleurs et leurs dossiers) et images
 * calées (GroundOverlay). Tout est lu sur l'appareil ; la partie reçoit ensuite
 * des objets, des zones et des images superposées par l'API ordinaire. Pur : le
 * document XML est fourni (DOMParser du navigateur, xmldom dans les tests).
 */

export interface KmlStyle {
  /** Couleur du trait (ou de l'icône), #rrggbb. */
  color?: string;
  width?: number;
  fill?: boolean;
  fillColor?: string;
  fillOpacity?: number;
}

export interface KmlPlacemark {
  kind: 'point' | 'line' | 'polygon';
  name: string;
  description: string;
  folder: string;
  coordinates: LonLat[];
  style: KmlStyle;
  /** ExtendedData (ex. `bse:icon`, `bse:affiliation` d'un KMZ exporté par l'app, D102). */
  data: Record<string, string>;
}

export interface KmlGroundOverlay {
  name: string;
  folder: string;
  /** Image : chemin dans le KMZ, ou adresse distante (non reprise). */
  href: string;
  /** Coins bas gauche, bas droit, haut droit, haut gauche (ordre de gx:LatLonQuad). */
  quad: [LonLat, LonLat, LonLat, LonLat] | null;
  box: { north: number; south: number; east: number; west: number; rotation: number } | null;
  opacity: number;
}

export interface KmlData {
  name: string;
  placemarks: KmlPlacemark[];
  overlays: KmlGroundOverlay[];
  /** Dossiers rencontrés, dans l'ordre du fichier ('' = racine). */
  folders: string[];
  /** Éléments illisibles ou non repris (modèles 3D, liens réseau…). */
  skipped: number;
}

type El = Element;

const local = (e: Node) => ((e as Element).localName || e.nodeName.replace(/^.*:/, '')) as string;
const kids = (e: El): El[] => Array.from(e.childNodes).filter((n): n is El => n.nodeType === 1);
const child = (e: El, name: string): El | undefined => kids(e).find((k) => local(k) === name);
const text = (e: El | undefined): string => (e?.textContent ?? '').trim();
const num = (e: El | undefined): number | undefined => {
  const v = Number(text(e));
  return text(e) !== '' && Number.isFinite(v) ? v : undefined;
};
/** Tous les descendants d'un nom (sans tenir compte de l'espace de noms). */
function all(e: El, name: string): El[] {
  const out: El[] = [];
  const walk = (n: El) => {
    for (const k of kids(n)) {
      if (local(k) === name) out.push(k);
      walk(k);
    }
  };
  walk(e);
  return out;
}

/** Couleur KML aabbggrr → #rrggbb et opacité. */
export function kmlColor(raw: string): { color: string; opacity: number } | null {
  const s = raw.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{8}$/i.test(s)) return null;
  return { color: `#${s.slice(6, 8)}${s.slice(4, 6)}${s.slice(2, 4)}`.toUpperCase(), opacity: parseInt(s.slice(0, 2), 16) / 255 };
}

/** « lon,lat[,alt] lon,lat… » → points. */
export function kmlCoordinates(raw: string): LonLat[] {
  const out: LonLat[] = [];
  for (const tuple of raw.trim().split(/\s+/)) {
    const [lon, lat] = tuple.split(',').map(Number);
    if (Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon!) <= 180 && Math.abs(lat!) <= 90) out.push([lon!, lat!]);
  }
  return out;
}

function readStyle(s: El): KmlStyle {
  const out: KmlStyle = {};
  const line = child(s, 'LineStyle');
  const poly = child(s, 'PolyStyle');
  const icon = child(s, 'IconStyle');
  const lc = line && kmlColor(text(child(line, 'color')));
  if (lc) out.color = lc.color;
  const w = line && num(child(line, 'width'));
  if (w !== undefined) out.width = w;
  const ic = icon && kmlColor(text(child(icon, 'color')));
  if (ic && !out.color) out.color = ic.color;
  if (poly) {
    const pc = kmlColor(text(child(poly, 'color')));
    if (pc) {
      out.fillColor = pc.color;
      out.fillOpacity = Math.round(pc.opacity * 100) / 100;
    }
    out.fill = text(child(poly, 'fill')) !== '0';
    if (text(child(poly, 'outline')) === '0' && !out.color && pc) out.color = pc.color;
  }
  return out;
}

/** Lit un document KML. */
export function parseKml(doc: Document): KmlData {
  const root = doc.documentElement;
  const styles = new Map<string, KmlStyle>();
  for (const s of all(root, 'Style')) {
    const id = s.getAttribute('id');
    if (id) styles.set(id, readStyle(s));
  }
  // StyleMap : on garde le style « normal ».
  const maps = new Map<string, string>();
  for (const m of all(root, 'StyleMap')) {
    const id = m.getAttribute('id');
    const normal = kids(m).find((p) => local(p) === 'Pair' && text(child(p, 'key')) === 'normal');
    const url = normal && text(child(normal, 'styleUrl'));
    if (id && url) maps.set(id, url.replace(/^.*#/, ''));
  }
  const styleOf = (pm: El): KmlStyle => {
    let id = text(child(pm, 'styleUrl')).replace(/^.*#/, '');
    if (maps.has(id)) id = maps.get(id)!;
    const shared = styles.get(id) ?? {};
    const inline = child(pm, 'Style');
    return inline ? { ...shared, ...readStyle(inline) } : shared;
  };
  const folderOf = (e: El): string => {
    const names: string[] = [];
    for (let p = e.parentNode as El | null; p && p.nodeType === 1; p = p.parentNode as El | null) {
      if (local(p) === 'Folder') names.unshift(text(child(p, 'name')) || '…');
    }
    return names.join(' / ');
  };

  const placemarks: KmlPlacemark[] = [];
  const folders: string[] = [];
  const seen = (f: string) => {
    if (!folders.includes(f)) folders.push(f);
  };
  let skipped = 0;

  for (const pm of all(root, 'Placemark')) {
    const name = text(child(pm, 'name'));
    const description = stripHtml(text(child(pm, 'description')));
    const folder = folderOf(pm);
    const style = styleOf(pm);
    const data: Record<string, string> = {};
    for (const d of all(pm, 'Data')) {
      const k = d.getAttribute('name');
      if (k) data[k] = text(child(d, 'value'));
    }
    const geoms = geometriesOf(pm);
    if (!geoms.length) {
      skipped++;
      continue;
    }
    for (const g of geoms) {
      const kind = local(g);
      if (kind === 'Point') {
        const [p] = kmlCoordinates(text(child(g, 'coordinates')));
        if (p) placemarks.push({ kind: 'point', name, description, folder, coordinates: [p], style, data });
        else skipped++;
      } else if (kind === 'LineString') {
        const pts = kmlCoordinates(text(child(g, 'coordinates')));
        if (pts.length >= 2) placemarks.push({ kind: 'line', name, description, folder, coordinates: pts, style, data });
        else skipped++;
      } else {
        const ring = kind === 'Polygon' ? all(g, 'outerBoundaryIs').flatMap((o) => all(o, 'LinearRing'))[0] : g;
        const pts = ring ? kmlCoordinates(text(child(ring, 'coordinates'))) : [];
        if (pts.length >= 3) placemarks.push({ kind: 'polygon', name, description, folder, coordinates: closeRing(pts), style, data });
        else skipped++;
      }
      seen(folder);
    }
  }

  const overlays: KmlGroundOverlay[] = [];
  for (const go of all(root, 'GroundOverlay')) {
    const href = text(child(child(go, 'Icon') ?? go, 'href'));
    const box = child(go, 'LatLonBox');
    const quadEl = child(go, 'LatLonQuad');
    const quadPts = quadEl ? kmlCoordinates(text(child(quadEl, 'coordinates'))) : [];
    const c = kmlColor(text(child(go, 'color')));
    const b = box
      ? { north: num(child(box, 'north')), south: num(child(box, 'south')), east: num(child(box, 'east')), west: num(child(box, 'west')), rotation: num(child(box, 'rotation')) ?? 0 }
      : null;
    const okBox = b && b.north !== undefined && b.south !== undefined && b.east !== undefined && b.west !== undefined && b.north > b.south;
    if (!href || (!okBox && quadPts.length !== 4)) {
      skipped++;
      continue;
    }
    const folder = folderOf(go);
    seen(folder);
    overlays.push({
      name: text(child(go, 'name')) || href.replace(/^.*\//, ''),
      folder,
      href,
      quad: quadPts.length === 4 ? (quadPts as KmlGroundOverlay['quad']) : null,
      box: okBox ? (b as NonNullable<KmlGroundOverlay['box']>) : null,
      opacity: c ? Math.round(c.opacity * 100) / 100 : 1,
    });
  }
  skipped += all(root, 'NetworkLink').length + all(root, 'Model').length + all(root, 'ScreenOverlay').length;

  const docName = text(child(all(root, 'Document')[0] ?? root, 'name'));
  return { name: docName, placemarks, overlays, folders, skipped };
}

/** Géométries d'un repère dans l'ordre du fichier (MultiGeometry déplié, anneaux d'un polygone exclus). */
function geometriesOf(pm: El): El[] {
  const out: El[] = [];
  const walk = (n: El) => {
    for (const k of kids(n)) {
      const name = local(k);
      if (name === 'Point' || name === 'LineString' || name === 'Polygon' || name === 'LinearRing') out.push(k);
      else if (name === 'MultiGeometry') walk(k);
    }
  };
  walk(pm);
  return out;
}

function closeRing(pts: LonLat[]): LonLat[] {
  const [a] = pts;
  const z = pts[pts.length - 1]!;
  return a![0] === z[0] && a![1] === z[1] ? pts : [...pts, a!];
}

/** Description KML (souvent en HTML) → texte. */
export function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Garde au plus `max` points, régulièrement répartis (premier et dernier compris). */
export function thin(pts: LonLat[], max: number): LonLat[] {
  if (pts.length <= max) return pts;
  const out: LonLat[] = [];
  for (let i = 0; i < max; i++) out.push(pts[Math.round((i * (pts.length - 1)) / (max - 1))]!);
  return out;
}

const M_PER_DEG = 111_320;
const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Placement d'une image calée : centre, largeur au sol et rotation (horaire). Une
 * LatLonBox tourne dans le sens inverse des aiguilles d'une montre ; un quadrilatère
 * se lit sur son bord bas (gauche → droite).
 */
export function overlayPlacementOf(o: KmlGroundOverlay): Pick<OverlayPlacement, 'center' | 'widthM' | 'rotation'> {
  if (o.quad) {
    const [bl, br, tr, tl] = o.quad;
    const center: LonLat = [(bl[0] + br[0] + tr[0] + tl[0]) / 4, (bl[1] + br[1] + tr[1] + tl[1]) / 4];
    const k = Math.cos(rad(center[1]));
    const dx = (br[0] - bl[0] + (tr[0] - tl[0])) / 2;
    const dy = (br[1] - bl[1] + (tr[1] - tl[1])) / 2;
    const east = dx * M_PER_DEG * k;
    const north = dy * M_PER_DEG;
    const bearing = (Math.atan2(east, north) * 180) / Math.PI; // azimut du bord bas, 90° si l'image est droite
    return { center, widthM: Math.max(1, Math.hypot(east, north)), rotation: Math.round((bearing - 90) * 10) / 10 };
  }
  const b = o.box!;
  const center: LonLat = [(b.east + b.west) / 2, (b.north + b.south) / 2];
  return { center, widthM: Math.max(1, (b.east - b.west) * M_PER_DEG * Math.cos(rad(center[1]))), rotation: -b.rotation };
}

export type ImportVisibility = { mode: 'all' } | { mode: 'team'; teamId: string } | { mode: 'orga' };

export interface ImportOptions {
  folders: ReadonlySet<string>;
  /** Surfaces : zones de l'orga, ou dessins. */
  polygonsAs: 'zones' | 'drawings';
  linesAs: 'zones' | 'drawings';
  points: boolean;
  images: boolean;
  visibility: ImportVisibility;
}

/** Icône des repères importés : point de coordination (liseré à la couleur du fichier). */
export const IMPORT_MARKER_ICON = 'coordination-point';
export const MAX_POINTS = 500;

const label = (s: string) => s.slice(0, 60);

/** Ce qu'on envoie à la partie, selon les choix de l'orga. Pur. */
export function buildImport(data: KmlData, opt: ImportOptions, newId: () => string) {
  const share =
    opt.visibility.mode === 'all'
      ? { shareScope: 'all' as const, teamId: null }
      : opt.visibility.mode === 'team'
        ? { shareScope: 'team' as const, teamId: opt.visibility.teamId }
        : { shareScope: 'self' as const, teamId: null };
  const objects: CreateMapObject[] = [];
  const zones: Array<{ type: 'Feature'; properties: { name: string; stroke: string }; geometry: { type: 'Polygon' | 'LineString'; coordinates: unknown } }> = [];
  for (const p of data.placemarks) {
    if (!opt.folders.has(p.folder)) continue;
    const color = p.style.color ?? p.style.fillColor ?? '#FFD24D';
    const base = { id: newId(), label: label(p.name), comment: p.description.slice(0, 500), recipientMembershipId: null, ...share };
    const asZone = (p.kind === 'polygon' && opt.polygonsAs === 'zones') || (p.kind === 'line' && opt.linesAs === 'zones');
    if (p.kind === 'point') {
      if (!opt.points) continue;
      // Icône et affiliation d'un KMZ exporté par l'app ; sinon le point de coordination.
      const icon = /^[a-z0-9-]{1,80}$/.test(p.data['bse:icon'] ?? '') ? p.data['bse:icon']! : IMPORT_MARKER_ICON;
      const aff = p.data['bse:affiliation'];
      const affiliation = aff === 'friend' || aff === 'hostile' || aff === 'neutral' ? aff : 'unknown';
      objects.push({ ...base, kind: 'marker', geometry: { type: 'Point', coordinates: p.coordinates[0]! }, style: { iconKey: icon, affiliation, color, showTime: false } as CreateMapObject['style'] });
    } else if (asZone) {
      const coords = p.kind === 'polygon' ? [closeRing(thin(p.coordinates, MAX_POINTS - 1))] : thin(p.coordinates, MAX_POINTS);
      zones.push({ type: 'Feature', properties: { name: label(p.name) || (p.kind === 'polygon' ? 'Zone' : 'Ligne'), stroke: color }, geometry: { type: p.kind === 'polygon' ? 'Polygon' : 'LineString', coordinates: coords } });
    } else if (p.kind === 'line') {
      objects.push({ ...base, kind: 'line', geometry: { type: 'LineString', coordinates: thin(p.coordinates, MAX_POINTS) }, style: { color, width: Math.min(12, Math.max(1, Math.round(p.style.width ?? 3))), showTime: false } as CreateMapObject['style'] });
    } else {
      objects.push({
        ...base,
        kind: 'polygon',
        geometry: { type: 'Polygon', coordinates: [closeRing(thin(p.coordinates, MAX_POINTS - 1))] },
        style: { color, width: Math.min(12, Math.max(1, Math.round(p.style.width ?? 2))), fill: p.style.fill !== false, fillOpacity: Math.min(1, p.style.fillOpacity ?? 0.2), showTime: false } as CreateMapObject['style'],
      });
    }
  }
  const images = opt.images ? data.overlays.filter((o) => opt.folders.has(o.folder)) : [];
  return { objects, zones: { type: 'FeatureCollection' as const, features: zones }, images, share };
}

/** Résumé par sorte, pour l'aperçu. */
export function countByKind(data: KmlData, folders: ReadonlySet<string>) {
  const ps = data.placemarks.filter((p) => folders.has(p.folder));
  return {
    points: ps.filter((p) => p.kind === 'point').length,
    lines: ps.filter((p) => p.kind === 'line').length,
    polygons: ps.filter((p) => p.kind === 'polygon').length,
    images: data.overlays.filter((o) => folders.has(o.folder)).length,
  };
}

