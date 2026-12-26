import type { Zone } from '@bse/shared';
import { bearing, distance, type LonLat } from '@web/objects/geometry';
import { plain } from '../emergency';
import { zoneRing } from '../limits';
import { DOCTRINE, type Style } from '../profile';
import type { Limits } from '../protocol';
import { BUILDING, WATER, type Grid } from './grid';
import { cardinal, centerOf, choosePlaces, describeSpot, placeTitle, settingAt, type Place } from './places';
import { findPositions, routeBetween, type Position, type PositionKind, type Spot } from './positions';
import { findSectors, type Sector } from './sectors';
import type { Terrain } from './terrain';

const REFRESH_MS = 15_000;
const MAX_TARGETS = 3;
/** Genre de position demandé en toutes lettres. */
const ASKED_KIND: ReadonlyArray<[RegExp, PositionKind]> = [[/\b(?:embuscade|embusque|piege)/, 'embuscade'], [/\b(?:surveill|observ|guet|garder un oeil)/, 'observation']];
/** Distance à un bâtiment interdit en dessous de laquelle un ordre le rappelle. */
const WARN_M = 50;

export interface Anchors {
  units: readonly Spot[];
  contacts: readonly Spot[];
  /** Objectifs et drapeaux. */
  objectives: readonly Spot[];
  /** Tout ce qu'un joueur peut nommer, hors lieux du terrain : objectifs, zones, marqueurs. */
  named: ReadonlyArray<Spot & { name: string }>;
}
/** Question en cours : ses mots, et d'où elle est posée. */
export interface Focus {
  texts: readonly string[];
  from: LonLat | null;
}

/** Mots assez longs pour porter un sens, au singulier. */
export const keywords = (s: string) => plain(s).trim().split(' ').filter((w) => w.length >= 4).map((w) => w.replace(/[sx]$/, ''));

/** Un guetteur caché s'approche plus que ne le veut le style défensif. */
const OBSERVE_STANDOFF_M = 80;

/** Passé à moins de cela du meilleur point d'un secteur, on l'a vu. */
const SEEN_M = 80;

/** Le terrain vu d'un camp : ses limites, ses lieux L, ses positions P, ses secteurs K. Rien n'y vient de l'autre camp. */
export class Ground {
  sectors: Sector[] = [];
  /** Dernier passage des nôtres, par secteur. */
  readonly seen = new Map<string, number>();
  places: Place[] = [];
  positions: Position[] = [];
  private mask = new Uint8Array(0);
  private key = '';
  private computedAt = 0;
  private positionsKey = '';
  /** Pendant un tour de l'IA, ses références ne doivent pas changer sous ses pieds. */
  private focus: Focus | null = null;
  private held = false;
  /** Lieu dont parle la question en cours. */
  askedRef: string | null = null;

  constructor(
    private readonly terrain: Terrain,
    private readonly maxSlope: number,
  ) {}

  /** Début et fin d'un tour : les positions sont recalculées autour de la question, puis figées. */
  hold(focus: Focus | null): void {
    this.focus = focus;
    this.held = false;
    this.askedRef = null;
    this.positionsKey = '';
  }

  /** Poste d'embuscade sur un but et point de repli, d'après le terrain ; une case vide : rien de convenable. Après `update`. */
  ambush(from: LonLat, foe: LonLat): { post: LonLat | null; rally: LonLat | null } {
    const { grid } = this.terrain;
    if (!grid || this.mask.length !== grid.width * grid.height) return { post: null, rally: null };
    const found = findPositions(grid, { target: { ref: 'but', at: foe }, units: [{ ref: 'eux', at: from }], contacts: [{ ref: 'but', at: foe }], mask: this.mask, maxSlope: this.maxSlope, style: 'guerrilla', standoffM: DOCTRINE.guerrilla.standoffM, all: true, first: 'embuscade' });
    const at = (...kinds: PositionKind[]): LonLat | null => kinds.map((k) => found.find((p) => p.kind === k)?.at).find((x) => !!x) ?? null;
    return { post: at('embuscade', 'appui', 'observation'), rally: at('regroupement') };
  }

  /** Où sont les nôtres : les secteurs qu'ils voient sont notés. */
  visit(points: readonly LonLat[], now: number): void {
    for (const s of this.sectors) if (points.some((p) => distance(p, s.at) <= Math.max(SEEN_M, s.sizeM / 3))) this.seen.set(s.id, now);
  }

  /** Meilleur poste vers `toward`, au plus près de `from` ; `sees` : il voit le but. Null : rien de convenable. */
  observe(from: LonLat, toward: LonLat, foe: LonLat | null): { at: LonLat; sees: boolean } | null {
    const { grid } = this.terrain;
    if (!grid || this.mask.length !== grid.width * grid.height) return null;
    const found = findPositions(grid, { target: { ref: 'but', at: toward }, units: [{ ref: 'eux', at: from }], contacts: foe ? [{ ref: 'but', at: foe }] : [], mask: this.mask, maxSlope: this.maxSlope, style: 'defensive', standoffM: OBSERVE_STANDOFF_M, all: true, first: 'observation' });
    const best = (['observation', 'appui', 'défense', 'embuscade'] as const).map((k) => found.find((p) => p.kind === k)).find((p) => !!p);
    return best ? { at: best.at, sees: best.facts.includes('vue dessus') } : null;
  }

  /** Itinéraire favorable entre deux points ; null sans terrain analysé ou sans passage. Après `update`. */
  route(from: LonLat, to: LonLat, foes: readonly LonLat[]) {
    const { grid } = this.terrain;
    return grid && this.mask.length === grid.width * grid.height ? routeBetween(grid, from, to, this.mask, this.maxSlope, foes) : null;
  }

  get grid(): Grid | null {
    return this.terrain.grid;
  }

  /** Remet lieux et positions à jour. `refOf` donne la référence d'un lieu L. */
  update(limits: Limits, zones: readonly Zone[], anchors: Anchors, style: Style, refOf: (p: Place) => string, now: number): void {
    const { grid } = this.terrain;
    const special = zones.filter((z) => z.type === 'forbidden' || z.type === 'safe' || z.type === 'respawn');
    const key = `${this.terrain.version}|${JSON.stringify([limits.areas, limits.combat?.ring, special.map((z) => [z.type, z.geometry, z.style.radius])])}`;
    if (key !== this.key) {
      this.key = key;
      this.positionsKey = '';
      if (!grid || !limits.source) {
        this.places = [];
        this.positions = [];
        this.sectors = [];
        return;
      }
      this.mask = new Uint8Array(grid.width * grid.height);
      for (const ring of limits.areas) grid.polygon([ring], (i) => (this.mask[i] = 1));
      if (limits.combat) {
        const inside = new Uint8Array(this.mask.length);
        grid.polygon([limits.combat.ring], (i) => (inside[i] = 1));
        for (let i = 0; i < inside.length; i++) if (!inside[i]) this.mask[i] = 0;
      }
      for (const z of special.filter((x) => x.type !== 'forbidden')) grid.polygon([zoneRing(z) ?? []], (i) => this.mask[i] && (this.mask[i] = 2));
      for (const z of special.filter((x) => x.type === 'forbidden')) grid.polygon([zoneRing(z) ?? []], (i) => (this.mask[i] = 0));
      this.places = choosePlaces(grid, [...this.openBuildings(grid), ...this.terrain.places], (i) => this.mask[i] !== 0 && grid.standable(i, this.maxSlope));
      this.sectors = findSectors(grid, this.mask, this.maxSlope, (p) => this.landmark(p));
    }
    if (!grid || !limits.source || this.held) return;

    const targets = this.targets(anchors, refOf);
    const near = (list: readonly Spot[]) => list.map((s) => [s.ref, Math.round(s.at[0] * 4000), Math.round(s.at[1] * 4000)]);
    const positionsKey = JSON.stringify([style, near(targets), near(anchors.units), near(anchors.contacts), this.focus?.texts]);
    if (positionsKey !== this.positionsKey && (this.positionsKey === '' || now - this.computedAt >= REFRESH_MS)) {
      this.positionsKey = positionsKey;
      this.computedAt = now;
      const taken = new Set<string>();
      const first = ASKED_KIND.find(([words]) => this.focus?.texts.some((t) => words.test(plain(t))))?.[1] ?? null;
      this.positions = targets
        .flatMap((target) => findPositions(grid, { target, units: anchors.units, contacts: anchors.contacts, mask: this.mask, maxSlope: this.maxSlope, style, standoffM: DOCTRINE[style].standoffM, all: this.focus !== null && target === targets[0], first }))
        .filter((p) => !taken.has(p.id) && taken.add(p.id));
    }
    if (this.focus) this.held = true;
  }

  /** Pourquoi on n'envoie personne à cet endroit, ou null. `chosen` : point calculé par décalage, où une route se refuse aussi. */
  problem(p: LonLat, chosen: boolean): string | null {
    const grid = this.terrain.grid;
    const i = grid?.index(p) ?? null;
    if (!grid || i === null) return null;
    const c = grid.cover[i]!;
    if (c === WATER) return 'lieu dans l\'eau';
    if (c === BUILDING) return this.terrain.isOpen(grid.data.buildings[grid.owner[i]!]!.id) ? null : 'lieu dans un bâtiment où l\'on ne peut pas entrer';
    if (grid.slope(i).deg > this.maxSlope) return `pente dangereuse (${Math.round(grid.slope(i).deg)}°)`;
    return chosen && !grid.standable(i, this.maxSlope) ? 'lieu sur une route ou un chemin' : null;
  }

  /** Un bâtiment interdit est-il tout proche ? Les joueurs envoyés là doivent le savoir. */
  nearClosed(p: LonLat): boolean {
    const grid = this.terrain.grid;
    const i = grid?.index(p) ?? null;
    if (!grid || i === null || grid.toBuilding[i]! > WARN_M) return false;
    const r = Math.ceil(WARN_M / grid.cell);
    const [x, y] = [i % grid.width, Math.floor(i / grid.width)];
    for (let cy = Math.max(0, y - r); cy <= Math.min(grid.height - 1, y + r); cy++) {
      for (let cx = Math.max(0, x - r); cx <= Math.min(grid.width - 1, x + r); cx++) {
        const owner = grid.owner[cy * grid.width + cx]!;
        if (owner >= 0 && !this.terrain.isOpen(grid.data.buildings[owner]!.id)) return true;
      }
    }
    return false;
  }

  /** Milieu où se trouve un point, en un mot. */
  setting(p: LonLat): string | null {
    const i = this.terrain.grid?.index(p) ?? null;
    return i === null || this.terrain.grid!.data.reliefOnly ? null : settingAt(this.terrain.grid!, i);
  }

  /** Repère qu'un joueur comprend : « 250 m au nord de la Farge ». */
  landmark(p: LonLat): string | null {
    const near = (this.terrain.grid?.data.names ?? []).map((n) => ({ n, d: distance(n.at, p) })).sort((a, b) => a.d - b.d)[0];
    if (!near || near.d > 1000) return null;
    const side = cardinal(bearing(near.n.at, p));
    return near.d < 40 ? `à « ${near.n.name} »` : `${Math.round(near.d / 10) * 10} m ${/^[aeo]/.test(side) ? 'à l\'' : 'au '}${side} de « ${near.n.name} »`;
  }

  /** Lieu nommé dans un texte alors qu'il est loin du point donné, et qu'aucun nom proche n'y figure. */
  otherPlace(text: string, p: LonLat, withinM: number): string | null {
    const said = plain(text);
    const cited = (this.terrain.grid?.data.names ?? []).filter((n) => said.includes(plain(n.name)));
    return cited.length && cited.every((n) => distance(n.at, p) > withinM) ? cited[0]!.name : null;
  }

  describe(p: Place): string {
    const grid = this.terrain.grid!;
    const n = p.buildings.length;
    const open = p.buildings.filter((id) => this.terrain.isOpen(id)).length;
    const rights = p.kind === 'bâtiment ouvert' ? 'on peut y entrer' : n ? `${n} bâtiment${n > 1 ? 's' : ''}, ${open ? `${open} où l'on peut entrer` : 'entrée interdite'}` : '';
    const setting = p.kind === 'hauteur' || p.kind === 'lieu-dit' ? this.setting(p.at) : '';
    return [placeTitle(p), rights, setting, describeSpot(grid, p.at), p.name ? '' : this.landmark(p.at)].filter(Boolean).join(', ');
  }

  private openBuildings(grid: Grid): Place[] {
    return grid.data.buildings.flatMap((b, n) => {
      if (!this.terrain.isOpen(b.id)) return [];
      // Le milieu d'un bâtiment en L tombe dehors : on prend la case la plus proche qui est vraiment à lui, et permise.
      const center = centerOf(b);
      let best: { i: number; d: number } | null = null;
      grid.polygon([b.ring], (i) => {
        const d = distance(center, grid.point(i));
        if (grid.owner[i] === n && this.mask[i] === 1 && d < (best?.d ?? Infinity)) best = { i, d };
      });
      const cell = best as { i: number; d: number } | null;
      return cell ? [{ id: `ouvert:${b.id}`, kind: 'bâtiment ouvert' as const, name: '', at: grid.point(cell.i), buildings: [b.id], weight: 9 }] : [];
    });
  }

  /** Autour de quoi chercher : le lieu dont parle la question, puis objectifs et contacts les plus proches des unités. */
  private targets(a: Anchors, refOf: (p: Place) => string): Spot[] {
    const from = this.focus?.from ?? a.units[0]?.at ?? null;
    const far = (s: Spot) => Math.min(...(a.units.length ? a.units.map((u) => distance(u.at, s.at)) : [0]));
    const usual = [...a.contacts, ...a.objectives].sort((x, y) => far(x) - far(y));
    const asked = this.asked(a, refOf, from);
    this.askedRef = asked?.ref ?? null;
    // Rien à viser : les abords des unités elles-mêmes.
    const list = [...(asked ? [asked] : []), ...usual];
    return (list.length ? list : a.units).filter((s, i, all) => all.findIndex((x) => x.ref === s.ref) === i).slice(0, MAX_TARGETS);
  }
  private asked(a: Anchors, refOf: (p: Place) => string, from: LonLat | null): Spot | null {
    const wanted = new Set(this.focus?.texts.flatMap(keywords));
    if (!wanted.size) return null;
    return (
      [...a.named, ...this.places.map((p) => ({ ref: refOf(p), at: p.at, name: `${p.kind} ${p.name}` }))]
        .map((s) => {
          const words = new Set(keywords(s.name));
          const hits = [...words].filter((w) => wanted.has(w)).length;
          // À égalité, le nom dit en entier : « le hameau » désigne l'objectif « Hameau » avant « hameau Malaval ».
          return { s, hits: hits && hits + hits / words.size, d: from ? distance(from, s.at) : 0 };
        })
        .filter((x) => x.hits)
        .sort((x, y) => y.hits - x.hits || x.d - y.d)[0]?.s ?? null
    );
  }
}
