import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { metersPerPixel } from '@bse/shared';
import { distance, type LonLat } from '@web/objects/geometry';
import { insideRing } from '../limits';
import type { Limits, TerrainView } from '../protocol';
import { Grid } from './grid';
import { centerOf, findPlaces, type Place } from './places';
import { downloadTerrain, ZOOM, type Bbox, type TerrainData } from './source';

/** Marge autour des limites : pour comprendre les abords, sans jamais y conseiller de position. */
const MARGIN_M = 500;
/** Emprise trop grande : on analyse ce carré autour des joueurs, de 2 × HALF_M de côté. */
const HALF_M = 2000;
/** Environ 9 km sur 9 : au-delà, l'analyse prendrait trop de mémoire. */
const MAX_CELLS = 9_000_000;
const RETRY_MS = 60_000;
/** Un bâtiment dont l'IGN a changé l'identifiant est reconnu à sa place. */
const SAME_BUILDING_M = 8;

/** Emprise à analyser, arrondie vers l'extérieur : une limite retouchée de quelques mètres ne relance rien. */
export function bboxOf(limits: readonly Limits[]): Bbox | null {
  const pts = limits.flatMap((l) => l.areas.flat());
  if (!pts.length) return null;
  const [lons, lats] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const range = (v: number[]) => v.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)] as const, [Infinity, -Infinity] as const);
  const [w, e] = range(lons);
  const [s, n] = range(lats);
  const dLat = MARGIN_M / 110_540;
  const dLon = MARGIN_M / (111_320 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  const down = (v: number) => Math.floor(v * 1000) / 1000;
  const up = (v: number) => Math.ceil(v * 1000) / 1000;
  return [down(w - dLon), down(s - dLat), up(e + dLon), up(n + dLat)];
}

const tooBig = (b: Bbox) => ((b[2] - b[0]) * 111_320 * Math.cos((b[1] * Math.PI) / 180) * (b[3] - b[1]) * 110_540) / metersPerPixel(b[1], ZOOM) ** 2 > MAX_CELLS;
/** Carré autour d'un point, calé au centième de degré : quelques pas des joueurs ne relancent rien. */
function around([lon, lat]: LonLat): Bbox {
  const [x, y] = [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100];
  const [dLon, dLat] = [HALF_M / (111_320 * Math.cos((y * Math.PI) / 180)), HALF_M / 110_540];
  return [x - dLon, y - dLat, x + dLon, y + dLat].map((v) => Math.round(v * 1000) / 1000) as Bbox;
}
const contains = (a: Bbox, b: Bbox) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const area = (b: Bbox) => (b[2] - b[0]) * (b[3] - b[1]);
const fileOf = (b: Bbox) => `${b.map((v) => v.toFixed(3)).join('_')}.json.gz`;

const pack = (d: TerrainData) => gzipSync(JSON.stringify({ ...d, heights: { ...d.heights, dm: Buffer.from(d.heights.dm.buffer, d.heights.dm.byteOffset, d.heights.dm.byteLength).toString('base64') } }));
function unpack(gz: Buffer): TerrainData {
  const d = JSON.parse(gunzipSync(gz).toString('utf8')) as Omit<TerrainData, 'heights'> & { heights: Omit<TerrainData['heights'], 'dm'> & { dm: string } };
  const bytes = Buffer.from(d.heights.dm, 'base64');
  const dm = new Int16Array(bytes.length / 2);
  bytes.copy(Buffer.from(dm.buffer));
  return { ...d, heights: { ...d.heights, dm } };
}

/** Choix de l'orga : les seuls bâtiments où l'on peut entrer, par identifiant IGN, avec leur place en secours. */
type Choices = Record<string, LonLat>;

/**
 * Le terrain, neutre et partagé par les deux camps : téléchargé et analysé une fois, gardé sur le disque. Il ne
 * connaît rien de la partie, sauf l'emprise à couvrir.
 */
export class Terrain {
  grid: Grid | null = null;
  places: Place[] = [];
  /** Change à chaque nouvelle analyse et à chaque choix de bâtiment. */
  version = 0;
  private open = new Set<string>();
  private choices: Choices = {};
  private wanted: Bbox | null = null;
  private limits: readonly Limits[] = [];
  private limitsKey = '';
  private status: TerrainView['status'] = 'none';
  private error: string | null = null;
  private loading = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dir: string,
    private readonly onChange: () => void,
    private readonly download: (bbox: Bbox) => Promise<TerrainData> = downloadTerrain,
  ) {
    try {
      this.choices = JSON.parse(readFileSync(this.choicesFile, 'utf8')) as Choices;
    } catch (err) {
      // Fichier abîmé : on s'arrête plutôt que de perdre les choix au prochain clic.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`Fichier illisible : ${this.choicesFile}. Corrigez-le ou renommez-le, puis relancez.`, { cause: err });
    }
  }
  private get choicesFile() {
    return join(this.dir, 'buildings.json');
  }

  /** Limites à couvrir. Appelé à chaque changement de la partie : ne fait rien si elles sont déjà couvertes. */
  need(limits: readonly Limits[], focus: LonLat | null = null): void {
    const known = limits.filter((l) => l.source);
    const whole = bboxOf(known);
    // shortcut: un seul carré pour les deux camps ; deux camps à plus de 4 km l'un de l'autre se le disputeraient.
    const near = whole && focus && tooBig(whole) ? around(focus) : null;
    const key = JSON.stringify([known.map((l) => l.areas), near]);
    if (key === this.limitsKey) return;
    this.limitsKey = key;
    this.limits = known;
    const bbox = near ?? whole;
    this.version++;
    if (!bbox || (this.grid && contains(this.grid.data.bbox, bbox))) {
      // Limites retirées pendant un téléchargement : son résultat ne servira plus.
      if (!bbox) this.wanted = null;
      return this.onChange();
    }
    this.wanted = bbox;
    void this.load(bbox, false);
  }

  /** Retélécharge le terrain. Les choix de bâtiments n'en dépendent pas. */
  refresh(): void {
    const bbox = this.wanted ?? this.grid?.data.bbox;
    if (bbox) void this.load(bbox, true);
  }

  stop(): void {
    this.loading++;
    if (this.timer) clearTimeout(this.timer);
  }

  isOpen(id: string): boolean {
    return this.open.has(id);
  }

  /** « On peut entrer » ou « interdit ». Rien d'autre à dire d'un bâtiment. */
  setOpen(ids: readonly string[], open: boolean): void {
    const chosen = new Set(ids);
    const next = { ...this.choices };
    for (const b of this.grid?.data.buildings ?? []) {
      if (!chosen.has(b.id)) continue;
      // Le choix d'origine peut porter un ancien identifiant : il part avec le bâtiment.
      const at = centerOf(b);
      for (const [id, p] of Object.entries(next)) if (id === b.id || (!this.ids.has(id) && distance(p, at) < SAME_BUILDING_M)) delete next[id];
      if (open) next[b.id] = at;
    }
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(`${this.choicesFile}.tmp`, JSON.stringify(next, null, 1));
    renameSync(`${this.choicesFile}.tmp`, this.choicesFile);
    this.choices = next;
    this.match();
    this.version++;
    this.onChange();
  }

  view(): TerrainView {
    const inside = this.inside();
    return {
      status: this.status, error: this.error, version: this.version, fetchedAt: this.grid?.data.fetchedAt ?? null, reliefOnly: this.grid?.data.reliefOnly ?? false,
      buildings: inside.length, open: inside.filter((b) => this.open.has(b.id)).length,
    };
  }

  /** Pour la carte de l'orga : bâtiments dans les limites, et couches d'analyse en lecture seule. */
  mapData() {
    const d = this.grid?.data;
    const polygon = (rings: LonLat[][], properties: object) => ({ type: 'Feature' as const, properties, geometry: { type: 'Polygon' as const, coordinates: rings } });
    return {
      buildings: { type: 'FeatureCollection' as const, features: this.inside().map((b) => polygon([b.ring], { id: b.id, open: this.open.has(b.id) })) },
      cover: {
        type: 'FeatureCollection' as const,
        features: [
          ...(d?.vegetation ?? []).map((v) => polygon(v.rings, { kind: 'vegetation' })),
          ...(d?.water ?? []).map((w) => polygon(w.rings, { kind: 'water' })),
        ],
      },
    };
  }

  private insideCache: { key: string; list: TerrainData['buildings'] } | null = null;
  private inside(): TerrainData['buildings'] {
    const key = `${this.limitsKey}|${this.grid?.data.fetchedAt ?? ''}`;
    if (this.insideCache?.key !== key) {
      const list = (this.grid?.data.buildings ?? []).filter((b) => this.limits.some((l) => l.areas.some((ring) => insideRing(centerOf(b), ring))));
      this.insideCache = { key, list };
    }
    return this.insideCache.list;
  }

  private ids = new Set<string>();
  /** Rapproche les choix gardés des bâtiments de cette analyse : par identifiant, sinon par la place. */
  private match(): void {
    const buildings = this.grid?.data.buildings ?? [];
    this.ids = new Set(buildings.map((b) => b.id));
    const orphans = Object.entries(this.choices).filter(([id]) => !this.ids.has(id)).map(([, p]) => p);
    this.open = new Set(buildings.filter((b) => this.choices[b.id] || (orphans.length && orphans.some((p) => distance(p, centerOf(b)) < SAME_BUILDING_M))).map((b) => b.id));
  }

  private async load(bbox: Bbox, fresh: boolean): Promise<void> {
    const mine = ++this.loading;
    if (this.timer) clearTimeout(this.timer);
    // Une autre partie, ailleurs : l'ancien terrain n'a plus rien à dire.
    if (this.grid && !contains(this.grid.data.bbox, bbox)) this.grid = null;
    this.status = 'loading';
    this.error = null;
    this.onChange();
    try {
      if (tooBig(bbox)) throw new TooBig('Terrain trop grand pour être analysé (9 km sur 9 environ au plus) : réduisez la zone de jeu dans MapLink.');
      const saved = fresh ? null : this.read(bbox);
      const data = saved ?? (await this.download(bbox));
      if (mine !== this.loading) return;
      if (!saved) this.write(data);
      this.grid = new Grid(data);
      this.places = findPlaces(this.grid);
      this.match();
      this.status = 'ready';
      this.wanted = null;
      this.version++;
    } catch (err) {
      if (mine !== this.loading) return;
      this.status = 'error';
      this.error = err instanceof Error ? err.message : 'Analyse du terrain impossible.';
      if (!(err instanceof TooBig)) this.timer = setTimeout(() => void this.load(bbox, fresh), RETRY_MS);
    }
    this.onChange();
  }

  private read(bbox: Bbox): TerrainData | null {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return null;
    }
    const fit = names
      .filter((n) => n.endsWith('.json.gz'))
      .map((n) => ({ n, b: n.slice(0, -'.json.gz'.length).split('_').map(Number) as Bbox }))
      .filter(({ b }) => b.length === 4 && contains(b, bbox))
      .sort((a, b) => area(a.b) - area(b.b))[0];
    if (!fit) return null;
    try {
      const data = unpack(readFileSync(join(this.dir, fit.n)));
      return data.version === 1 ? data : null;
    } catch {
      // Copie abîmée : elle se retélécharge, contrairement aux choix de l'orga.
      return null;
    }
  }
  private write(data: TerrainData): void {
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, fileOf(data.bbox));
    writeFileSync(`${file}.tmp`, pack(data));
    renameSync(`${file}.tmp`, file);
  }
}
class TooBig extends Error {}
