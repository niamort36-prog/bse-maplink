import { inflateSync } from 'node:zlib';
import { lonLatToWorld, terrariumHeight } from '@bse/shared';
import type { LonLat } from '@web/objects/geometry';

/*
 * Téléchargement du terrain : occupation du sol (BD TOPO de l'IGN, WFS sans clé) et relief (tuiles terrarium de la
 * carte 3D). Fait une fois, avant la partie ; ensuite tout vient du disque.
 */

/** Ouest, sud, est, nord. */
export type Bbox = [number, number, number, number];
export const ZOOM = 15;

/** Ce qu'on garde de chaque bâtiment. `id` : identifiant IGN (`cleabs`), stable d'une édition à l'autre. */
export interface Building {
  id: string;
  ring: LonLat[];
  /** Hauteur en mètres ; 0 si l'IGN ne la donne pas. */
  height: number;
  nature: string;
  uses: string[];
}
export interface Area {
  kind: string;
  /** Contour, puis trous. */
  rings: LonLat[][];
}
export interface Line {
  kind: string;
  line: LonLat[];
  width: number;
}
export interface Named {
  kind: string;
  name: string;
  at: LonLat;
}

export interface TerrainData {
  version: 1;
  bbox: Bbox;
  fetchedAt: string;
  /** Aucune donnée IGN ici (hors de France) : relief seul. */
  reliefOnly: boolean;
  buildings: Building[];
  vegetation: Area[];
  water: Area[];
  hedges: Line[];
  streams: Line[];
  roads: Line[];
  names: Named[];
  heights: { x0: number; y0: number; width: number; height: number; /** Altitudes en décimètres. */ dm: Int16Array };
}

const WFS = 'https://data.geopf.fr/wfs/ows';
const TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const PAGE = 1000;
const MAX_PAGES = 60;

interface Feature {
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, string | number | boolean | null>;
}

async function get(url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (res?.ok) return res;
    if (attempt === 3) throw new Error(`${new URL(url).hostname} ne répond pas${res ? ` (${res.status})` : ''}`);
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
}

/** Une couche entière, page par page. En EPSG:4326, ce service attend longitude puis latitude. */
async function layer(name: string, bbox: Bbox): Promise<Feature[]> {
  const out: Feature[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({
      SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: `BDTOPO_V3:${name}`, OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:4326',
      BBOX: `${bbox.join(',')},EPSG:4326`, COUNT: String(PAGE), STARTINDEX: String(page * PAGE), SORTBY: 'cleabs',
    });
    const { features } = (await (await get(`${WFS}?${query.toString()}`)).json()) as { features?: Feature[] };
    if (!features) throw new Error(`Réponse inattendue de l'IGN pour ${name}`);
    out.push(...features);
    if (features.length < PAGE) return out;
  }
  // Une couche tronquée ferait croire à des champs là où il y a des maisons.
  throw new Error('Terrain trop dense : réduisez la zone de jeu.');
}

const round = (c: number[]): LonLat => [Math.round(c[0]! * 1e6) / 1e6, Math.round(c[1]! * 1e6) / 1e6];
const polygons = (f: Feature): LonLat[][][] => {
  const g = f.geometry;
  if (g?.type === 'Polygon') return [(g.coordinates as number[][][]).map((r) => r.map(round))];
  if (g?.type === 'MultiPolygon') return (g.coordinates as number[][][][]).map((p) => p.map((r) => r.map(round)));
  return [];
};
const lines = (f: Feature): LonLat[][] => {
  const g = f.geometry;
  if (g?.type === 'LineString') return [(g.coordinates as number[][]).map(round)];
  if (g?.type === 'MultiLineString') return (g.coordinates as number[][][]).map((l) => l.map(round));
  return [];
};
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const number = (v: unknown) => (typeof v === 'number' ? v : 0);
/** Au sol ou en surface : ni buse, ni tunnel. */
const visible = (f: Feature) => !text(f.properties.position_par_rapport_au_sol).startsWith('-');
const center = (f: Feature): LonLat | null => {
  if (f.geometry?.type === 'Point') return round(f.geometry.coordinates as number[]);
  const ring = polygons(f)[0]?.[0];
  return ring ? [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length] : null;
};

/** PNG 8 bits RVB ou RVBA non entrelacé : le format des tuiles terrarium, sans dépendance de plus. */
export function decodePng(png: Buffer): { width: number; height: number; channels: number; pixels: Uint8Array } {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error('Tuile de relief illisible');
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = ({ 2: 3, 6: 4 } as Record<number, number>)[png[25]!];
  if (png[24] !== 8 || !channels || png[28] !== 0) throw new Error('Tuile de relief illisible');
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const size = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * channels;
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const a = x >= channels ? pixels[i - channels]! : 0;
      const b = y ? pixels[i - stride]! : 0;
      const c = y && x >= channels ? pixels[i - stride - channels]! : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      pixels[i] = raw[y * (stride + 1) + 1 + x]! + add;
    }
  }
  return { width, height, channels, pixels };
}

async function relief(bbox: Bbox): Promise<TerrainData['heights']> {
  const [xa, ya] = lonLatToWorld(bbox[0], bbox[3], ZOOM).map(Math.floor) as [number, number];
  const [xb, yb] = lonLatToWorld(bbox[2], bbox[1], ZOOM).map(Math.ceil) as [number, number];
  const width = xb - xa;
  const height = yb - ya;
  const dm = new Int16Array(width * height);
  const tiles: Array<[number, number]> = [];
  for (let ty = ya >> 8; ty <= (yb - 1) >> 8; ty++) for (let tx = xa >> 8; tx <= (xb - 1) >> 8; tx++) tiles.push([tx, ty]);
  await pool(tiles, 6, async ([tx, ty]) => {
    const t = decodePng(Buffer.from(await (await get(`${TILES}/${ZOOM}/${tx}/${ty}.png`)).arrayBuffer()));
    for (let y = Math.max(ya, ty * 256); y < Math.min(yb, ty * 256 + 256); y++) {
      for (let x = Math.max(xa, tx * 256); x < Math.min(xb, tx * 256 + 256); x++) {
        const i = ((y - ty * 256) * t.width + x - tx * 256) * t.channels;
        dm[(y - ya) * width + x - xa] = Math.round(terrariumHeight(t.pixels[i]!, t.pixels[i + 1]!, t.pixels[i + 2]!) * 10);
      }
    }
  });
  return { x0: xa, y0: ya, width, height, dm };
}

async function pool<T>(items: readonly T[], size: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await run(items[next++]!);
  }));
}

/** Télécharge tout, ou échoue en entier : un terrain à trous donnerait de faux conseils. */
export async function downloadTerrain(bbox: Bbox): Promise<TerrainData> {
  const names = ['batiment', 'zone_de_vegetation', 'surface_hydrographique', 'haie', 'troncon_hydrographique', 'troncon_de_route', 'zone_d_habitation', 'lieu_dit_non_habite', 'zone_d_activite_ou_d_interet'] as const;
  const got = {} as Record<(typeof names)[number], Feature[]>;
  const [heights] = await Promise.all([relief(bbox), pool(names, 3, async (n) => void (got[n] = await layer(n, bbox)))]);
  const named = (n: (typeof names)[number]): Named[] =>
    got[n].flatMap((f) => {
      const name = text(f.properties.toponyme) || text(f.properties.nature_detaillee);
      const at = center(f);
      return name && at ? [{ kind: text(f.properties.nature), name, at }] : [];
    });
  return {
    version: 1,
    bbox,
    fetchedAt: new Date().toISOString(),
    reliefOnly: names.every((n) => !got[n].length),
    buildings: got.batiment
      .filter((f) => !/ruine|projet|construction/i.test(text(f.properties.etat_de_l_objet)))
      .flatMap((f) => {
        const ring = polygons(f)[0]?.[0];
        return ring ? [{ id: text(f.properties.cleabs), ring, height: number(f.properties.hauteur), nature: text(f.properties.nature), uses: [text(f.properties.usage_1), text(f.properties.usage_2)].filter(Boolean) }] : [];
      }),
    vegetation: got.zone_de_vegetation.flatMap((f) => polygons(f).map((rings) => ({ kind: text(f.properties.nature), rings }))),
    water: got.surface_hydrographique.filter(visible).flatMap((f) => polygons(f).map((rings) => ({ kind: text(f.properties.nature), rings }))),
    hedges: got.haie.flatMap((f) => lines(f).map((line) => ({ kind: 'Haie', line, width: 3 }))),
    streams: got.troncon_hydrographique.filter(visible).flatMap((f) => lines(f).map((line) => ({ kind: text(f.properties.persistance), line, width: 3 }))),
    roads: got.troncon_de_route.filter(visible).flatMap((f) => lines(f).map((line) => ({ kind: text(f.properties.nature), line, width: number(f.properties.largeur_de_chaussee) || 3 }))),
    names: [...named('zone_d_habitation'), ...named('lieu_dit_non_habite'), ...named('zone_d_activite_ou_d_interet')],
    heights,
  };
}
