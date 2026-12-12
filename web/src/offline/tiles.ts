import type { Basemap, RasterLayerDef } from '../map/basemaps';

/** Cache des tuiles téléchargées exprès (emprise de la partie) : jamais purgé automatiquement. */
export const OFFLINE_TILE_CACHE = 'bse-tiles-offline';
/** Cache des tuiles vues en naviguant : limité, les plus anciennes partent. */
export const RUNTIME_TILE_CACHE = 'bse-tiles';
/** Plafond d'un téléchargement : au-delà, on demande de réduire le zoom (poids, quotas des serveurs). */
export const MAX_OFFLINE_TILES = 6_000;
/** Taille moyenne observée d'une tuile raster IGN, pour l'estimation affichée. */
export const AVG_TILE_BYTES = 25_000;

export interface Tile {
  z: number;
  x: number;
  y: number;
}
export type Bbox = [west: number, south: number, east: number, north: number];

/** Tuile Web Mercator contenant un point. Pur. */
export function tileOf(lon: number, lat: number, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const r = (clampedLat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** Rectangle englobant d'un anneau de coordonnées. Pur. */
export function bboxOf(ring: ReadonlyArray<readonly [number, number] | number[]>): Bbox {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of ring) {
    w = Math.min(w, lon!);
    e = Math.max(e, lon!);
    s = Math.min(s, lat!);
    n = Math.max(n, lat!);
  }
  return [w, s, e, n];
}

/** Toutes les tuiles couvrant le rectangle, du zoom min au zoom max inclus. Pur. */
export function tilesForBbox([w, s, e, n]: Bbox, minZoom: number, maxZoom: number): Tile[] {
  const out: Tile[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const a = tileOf(w, n, z);
    const b = tileOf(e, s, z);
    for (let x = a.x; x <= b.x; x++) for (let y = a.y; y <= b.y; y++) out.push({ z, x, y });
  }
  return out;
}

/** Nombre de tuiles sans les énumérer (pour l'estimation avant téléchargement). Pur. */
export function countTiles([w, s, e, n]: Bbox, minZoom: number, maxZoom: number): number {
  let total = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const a = tileOf(w, n, z);
    const b = tileOf(e, s, z);
    total += (b.x - a.x + 1) * (b.y - a.y + 1);
  }
  return total;
}

export const tileUrl = (template: string, t: Tile) => template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));

/**
 * Adresses à télécharger pour un fond : chaque couche jusqu'à son propre zoom
 * max. OpenStreetMap interdit le téléchargement en masse : `offline: false`.
 */
export function offlineUrls(basemap: Basemap, bbox: Bbox, minZoom: number, maxZoom: number): string[] {
  if (basemap.offline === false) return [];
  return layerUrls(basemap.layers, bbox, minZoom, maxZoom);
}

/** Adresses des tuiles de couches données (fond ou relief 3D), chacune jusqu'à son zoom max. Pur. */
export function layerUrls(layers: readonly Pick<RasterLayerDef, 'tiles' | 'maxzoom'>[], bbox: Bbox, minZoom: number, maxZoom: number): string[] {
  return layers.flatMap((layer) => tilesForBbox(bbox, minZoom, Math.min(maxZoom, layer.maxzoom)).map((t) => tileUrl(layer.tiles, t)));
}

/** Les tuiles relèvent-elles du cache de carte ? (utilisé par le service worker) */
export const isTileRequest = (url: URL) =>
  url.hostname === 'data.geopf.fr'
    ? url.pathname.startsWith('/wmts')
    : url.hostname === 'tile.openstreetmap.org' || (url.hostname === 's3.amazonaws.com' && url.pathname.startsWith('/elevation-tiles-prod/'));

/** Protocole de carte qui remplace le service worker dans l'app iPhone (offline/tileProtocol.ts, D67). */
export const TILE_PROTOCOL = 'bsetile';

/** Adresse d'une tuile telle que la carte doit la demander : par le protocole ou en direct. Pur. */
export function tileSourceUrl(template: string, viaProtocol: boolean): string {
  return viaProtocol && template.startsWith('https://') ? `${TILE_PROTOCOL}://${template.slice('https://'.length)}` : template;
}

/** Adresse réseau (et clé de cache) d'une demande faite par ce protocole. Pur. */
export function networkUrl(url: string): string {
  return url.startsWith(`${TILE_PROTOCOL}://`) ? `https://${url.slice(TILE_PROTOCOL.length + 3)}` : url;
}
