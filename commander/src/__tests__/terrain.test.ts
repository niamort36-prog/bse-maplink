import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { destination, distance, type LonLat } from '@web/objects/geometry';
import { planAction, planProblem, sendsIndoors, type Action, type Context } from '../actions';
import { insideRing, limitsOf, zoneRing } from '../limits';
import { STYLES } from '../profile';
import type { CampState } from '../protocol';
import { buildSummary, Refs } from '../summary';
import { Grid } from '../terrain/grid';
import { Ground } from '../terrain/ground';
import { classify, clusters, findPlaces } from '../terrain/places';
import { decodePng, type Bbox, type Building, type TerrainData } from '../terrain/source';
import { bboxOf, Terrain } from '../terrain/terrain';
import { CENTER, NOW, state, zone } from './helpers';
import { block, box, data, FARM, go, house, WOOD } from './land';

const play = (half = 800) => zone(1, 'playArea', CENTER, { geometry: { type: 'Polygon', coordinates: [box(CENTER, half)] } });
const goal = zone(2, 'objective', go(45, 200), { name: 'Radio' });

let dir: string;
let downloads: Bbox[];
let source: () => TerrainData;
const terrains: Terrain[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'terrain-'));
  downloads = [];
  source = () => data();
});
afterEach(() => {
  for (const t of terrains.splice(0)) t.stop();
  rmSync(dir, { recursive: true, force: true });
});
async function open(zones = [play(), goal]): Promise<Terrain> {
  const t = new Terrain(dir, () => {}, (b) => {
    downloads.push(b);
    return Promise.resolve({ ...source(), bbox: b });
  });
  terrains.push(t);
  t.need([limitsOf(zones, null)]);
  await vi.waitFor(() => expect(t.view().status).not.toBe('loading'));
  return t;
}
function context(t: Terrain, extra: Partial<CampState> = {}, style: (typeof STYLES)[number] = 'defensive', focus: string | null = null) {
  const s = state({ zones: [play(), goal], ...extra });
  const limits = limitsOf(s.zones, null);
  const refs = new Refs();
  const ground = new Ground(t, 25);
  if (focus) ground.hold({ texts: [focus], from: null });
  const summary = buildSummary(s, limits, refs, new Map(), NOW, { on: ground, style });
  return { state: s, limits, refs, ground, places: summary.places, summary } satisfies Context & { summary: typeof summary };
}

describe('classement du terrain', () => {
  const kind = (buildings: Building[]) => {
    const grid = new Grid(data({ buildings }));
    const biggest = clusters(buildings).sort((a, b) => b.length - a.length)[0]!;
    return classify(biggest, grid);
  };
  it('reconnaît une ferme, un hameau, un village et une ville', () => {
    expect(kind([house('a', CENTER, 5, { uses: ['Agricole'] })])).toBe('ferme');
    expect(kind(data().buildings)).toBe('ferme probable');
    expect(kind(block('h', CENTER, 3, 30))).toBe('hameau');
    expect(kind(block('v', CENTER, 8, 35))).toBe('village');
    expect(kind(block('u', CENTER, 20, 22, 8))).toBe('ville');
    expect(kind([house('seule', CENTER)])).toBe('bâtiment isolé');
    expect(kind(block('z', CENTER, 3, 50, 18).map((b) => ({ ...b, uses: ['Industriel'] })))).toBe('zone industrielle');
  });
  it('reconnaît forêt, champ ouvert, hauteur et nom du lieu', () => {
    const hill = (e: number, n: number) => 300 + 30 * Math.exp(-((e + 500) ** 2 + (n + 500) ** 2) / 8000);
    const places = findPlaces(new Grid(data({}, 1600, hill)));
    const near = (k: string, p: LonLat) => places.filter((x) => x.kind === k).some((x) => distance(x.at, p) < 80);
    expect(near('forêt', WOOD)).toBe(true);
    expect(near('hauteur', destination(go(270, 500), 180, 500))).toBe(true);
    expect(places.some((x) => x.kind === 'champ ouvert')).toBe(true);
    expect(places.find((x) => x.kind === 'ferme probable')?.name).toBe('les Vergnes');
  });
  it('mesure pente et orientation', () => {
    const grid = new Grid(data({}, 800, (_, n) => 300 + n * 0.2));
    const { deg, aspect } = grid.slope(grid.index(CENTER)!);
    expect(deg).toBeCloseTo(11.3, 0);
    expect(aspect).toBeCloseTo(180, -1); // plus haut au nord : le versant regarde le sud
  });
  it('décode une tuile de relief, filtres compris', () => {
    // 2 × 2 en RVB : première ligne brute, seconde en différence avec celle du dessus.
    const raw = deflateSync(Buffer.from([0, 10, 20, 30, 40, 50, 60, 2, 1, 1, 1, 2, 2, 2]));
    const chunk = (type: string, body: Buffer) => Buffer.concat([Buffer.from([0, 0, 0, body.length]), Buffer.from(type), body, Buffer.alloc(4)]);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0])), chunk('IDAT', raw), chunk('IEND', Buffer.alloc(0))]);
    expect([...decodePng(png).pixels]).toEqual([10, 20, 30, 40, 50, 60, 11, 21, 31, 42, 52, 62]);
    expect(() => decodePng(Buffer.from('pas une image du tout, vraiment'))).toThrow('illisible');
  });
});

describe('lieux et positions d\'un camp', () => {
  it('reste dans les limites, hors de l\'eau, des routes, des bâtiments et des zones interdites, pour les quatre styles', async () => {
    const t = await open();
    const ban = zone(3, 'forbidden', go(20, 250));
    for (const style of STYLES) {
      const c = context(t, { zones: [play(), goal, ban] }, style, 'où surveiller la radio ?');
      expect(c.summary.terrain.places.length).toBeGreaterThan(0);
      expect(c.summary.terrain.places.length).toBeLessThanOrEqual(25);
      expect(c.summary.terrain.positions.length).toBeGreaterThan(0);
      for (const { at, ref } of [...c.summary.terrain.places, ...c.summary.terrain.positions]) {
        expect(insideRing(at, box(CENTER, 800)), ref).toBe(true);
        expect(insideRing(at, zoneRing(ban)!), ref).toBe(false);
        expect(c.ground.problem(at, true), ref).toBeNull();
      }
    }
  });
  it('question sur un lieu : les positions du style passent en premier', async () => {
    const t = await open();
    const first = STYLES.map((style) => context(t, {}, style, 'L\'ennemi est près de la radio. Vos ordres ?').summary.terrain.positions[0]?.text.split(' ')[0]);
    // Aucune embuscade possible dans ce décor : la guérilla passe à son regroupement.
    expect(first).toEqual(['défense', 'appui', 'observation', 'regroupement']);
  });

  it('les styles ne choisissent pas les mêmes positions', async () => {
    const t = await open();
    const texts = STYLES.map((style) => context(t, {}, style).summary.terrain.positions.map((p) => p.text).join());
    expect(new Set(texts).size).toBe(4);
    expect(texts[3]).toMatch(/embuscade|regroupement/);
  });
  it('cherche autour du lieu dont parle la question', async () => {
    const t = await open();
    const c = context(t, {}, 'defensive', 'Où se mettre pour surveiller la ferme des Vergnes ?');
    const farm = c.summary.terrain.places.find((p) => p.text.includes('les Vergnes'))!;
    expect(c.summary.terrain.positions[0]!.text).toContain('observation pour ferme probable « les Vergnes »');
    expect(c.summary.terrain.asked.length).toBeGreaterThan(1);
    expect(c.places.has(farm.ref)).toBe(true);
  });
  it('« la radio » désigne l\'objectif, et l\'itinéraire couvert y mène par des étapes permises', async () => {
    // Un bois en arc au sud-est : le chemin caché n'est pas le plus court.
    const wood = [[180, 60], [160, 220], [120, 330], [90, 420], [70, 400]].map(([b, d]) => ({ kind: 'Bois', rings: [box(go(b!, d!), 90)] }));
    source = () => data({ vegetation: wood, water: [], buildings: [], roads: [] });
    const t = await open([play(), zone(2, 'objective', go(60, 480), { name: 'Radio' })]);
    const c = context(t, { zones: [play(), zone(2, 'objective', go(60, 480), { name: 'Radio' })] }, 'offensive', 'itinéraire couvert vers la radio');
    expect(c.ground.askedRef).toBe('Z1');
    const route = c.ground.positions.filter((p) => p.route);
    expect(route.length).toBeGreaterThan(0);
    expect(route.length).toBeLessThanOrEqual(4);
    const text = c.summary.terrain.asked.find((x) => x.includes('itinéraire couvert de'))!;
    const refs = [...text.split('lieux : ')[1]!.matchAll(/\b[UP]\d+/g)].map((m) => m[0]);
    expect(refs).toHaveLength(route.length + 2);
    const draw: Action = { type: 'addDrawing', shape: 'arrow', places: refs.map((r) => ({ ref: r, bearingDeg: null, distanceM: null })), radiusM: null, label: '', affiliation: 'friend', to: null };
    expect(planAction(draw, c)).toHaveProperty('plan');
  });
  it('« le hameau » : la zone de l\'orga, dite à l\'IA et séparée du vrai hameau voisin', async () => {
    const zones = [play(), zone(2, 'objective', go(60, 300), { name: 'Hameau' })];
    source = () => data({ names: [{ kind: 'Lieu-dit habité', name: 'Malaval', at: go(270, 430) }], buildings: block('m', go(270, 430), 3, 25) });
    const t = await open(zones);
    const c = context(t, { zones }, 'defensive', 'Prenez le hameau.');
    const line = c.summary.terrain.asked[0]!;
    expect(line).toMatch(/^LE LIEU DEMANDÉ est Z\d « Hameau »/);
    expect(line).toMatch(/Ce n'est PAS L\d+ .*« Malaval »/);
    expect(line).toMatch(/donnez P\d+ comme lieu/);
    // Le code le refuse, même si le modèle ne suit pas la mise en garde.
    const [ref] = [...c.summary.terrain.twins.keys()];
    expect(planAction({ type: 'order', unit: 'U1', text: 'Avancez.', place: { ref: ref!, bearingDeg: null, distanceM: null } }, { ...c, terrain: c.summary.terrain })).toMatchObject({ refused: expect.stringContaining('pas « Hameau »') as string });
    // Le vrai hameau demandé par son nom : aucune mise en garde.
    expect(context(t, { zones }, 'defensive', 'Prenez Malaval.').summary.terrain.asked.join()).not.toContain('LE LIEU DEMANDÉ');
  });
  it('refuse un ordre dont le texte nomme un lieu loin de sa destination', async () => {
    source = () => data({ names: [{ kind: 'Lieu-dit habité', name: 'la Combe', at: go(270, 700) }] });
    const c = context(await open());
    const order: Action = { type: 'order', unit: 'U1', text: 'Tenez la Combe.', place: { ref: 'Z1', bearingDeg: null, distanceM: null } };
    expect(planAction(order, c)).toMatchObject({ refused: expect.stringContaining('la Combe') as string });
    expect(planAction({ ...order, text: 'Tenez la radio.' }, c)).toHaveProperty('plan');
  });
  it('sans limites, ne donne ni lieu ni position ; une limite modifiée est suivie aussitôt', async () => {
    const t = await open();
    expect(context(t, { zones: [goal] }).summary.terrain).toEqual({ places: [], positions: [], asked: [], twins: new Map() });
    const small = context(t, { zones: [play(150), goal] });
    for (const p of small.summary.terrain.places) expect(insideRing(p.at, box(CENTER, 150))).toBe(true);
  });
  it('ne dit rien du terrain tant qu\'il n\'est pas analysé', () => {
    const t = new Terrain(dir, () => {}, () => new Promise(() => {}));
    terrains.push(t);
    expect(context(t).summary.text).toContain('pas encore analysé');
  });
});

describe('sol des lieux donnés par l\'IA', () => {
  const at = (ref: string, bearingDeg: number | null = null, distanceM: number | null = null) => ({ ref, bearingDeg, distanceM });
  const order = (place: ReturnType<typeof at>): Action => ({ type: 'order', unit: 'U1', text: 'Avancez.', place });
  const refusal = (a: Action, c: Context) => {
    const r = planAction(a, c);
    return 'refused' in r ? r.refused : null;
  };
  it('n\'envoie personne dans l\'eau, dans un bâtiment interdit ni sur une route choisie par décalage', async () => {
    const c = context(await open());
    // U1 est au centre, sur la route ; la zone Z1 (« Radio ») est au nord-est.
    expect(refusal(order(at('U1', 180, 300)), c)).toContain('dans l\'eau');
    expect(refusal(order(at('U1', 90, 300)), c)).toContain('ne peut pas entrer');
    expect(refusal(order(at('U1', 270, 200)), c)).toContain('route');
    expect(refusal(order(at('U1')), c)).toBeNull();
    expect(refusal(order(at('P1')), c)).toBeNull();
    const farm = c.summary.terrain.places.find((p) => p.text.includes('les Vergnes'))!;
    expect(planAction(order(at(farm.ref)), c)).toMatchObject({ plan: { body: { body: 'Avancez. N\'entrez dans aucun bâtiment.' } } });
    expect(planAction(order(at('Z1')), c)).toMatchObject({ plan: { body: { body: 'Avancez.' } } });
    expect(refusal(order(at('P99')), c)).toBe('lieu inconnu : P99');
    // Un ennemi, lui, peut être signalé n'importe où.
    expect(refusal({ type: 'addMarker', icon: 'infantry', affiliation: 'hostile', label: 'Tireur', comment: '', place: at('U1', 90, 300), to: null }, c)).toBeNull();
  });
  it('envoie dans un bâtiment ouvert, et refuse la proposition s\'il est refermé entre-temps', async () => {
    const t = await open();
    t.setOpen(['maison'], true);
    const c = context(t);
    const spot = c.summary.terrain.places.find((p) => p.text.startsWith('bâtiment ouvert'))!;
    const r = planAction(order(at(spot.ref)), c);
    if ('refused' in r) throw new Error(r.refused);
    expect(distance(r.plan.points[0]!, FARM)).toBeLessThan(8);
    expect(planProblem(c, r.plan)).toBeNull();
    expect(r.plan.text).toContain('Seul bâtiment permis : à « les Vergnes ».');
    t.setOpen(['maison'], false);
    expect(planProblem(c, r.plan)).toContain('ne peut pas entrer');
    expect(context(t).summary.text).not.toContain('bâtiment ouvert,');
  });
});

describe('entrée dans les bâtiments', () => {
  it('reconnaît un texte qui y envoie des joueurs, pas celui qui l\'interdit', () => {
    for (const t of ['Alpha, retirez-vous dans le bâtiment ouvert au sud', 'Entrez dans la grange', 'Occupez la maison', 'Cachez-vous à l\'intérieur du hangar']) expect(sendsIndoors(t), t).toBe(true);
    for (const t of ['N\'entrez dans aucun bâtiment', 'L\'entrée dans les maisons est interdite', 'Ne pénétrez pas dans la grange', 'Allez dans le village', 'Tenez la lisière près de la maison']) expect(sendsIndoors(t), t).toBe(false);
  });
  it('refuse ce texte dans un message, et dans un ordre sans bâtiment ouvert comme lieu', async () => {
    const t = await open();
    const say: Action = { type: 'say', channel: 'team', to: null, text: 'Alpha, cachez-vous dans la maison.' };
    const order = (ref: string): Action => ({ type: 'order', unit: 'U1', text: 'Cachez-vous dans la maison.', place: { ref, bearingDeg: null, distanceM: null } });
    const c = context(t);
    expect(planAction(say, c)).toMatchObject({ refused: expect.stringContaining('dans un bâtiment') as string });
    expect(planAction(order('Z1'), c)).toMatchObject({ refused: expect.stringContaining('bâtiment ouvert') as string });
    t.setOpen(['maison'], true);
    const c2 = context(t);
    const spot = c2.summary.terrain.places.find((p) => p.text.startsWith('bâtiment ouvert'))!.ref;
    expect(planAction(order(spot), c2)).toHaveProperty('plan');
    // Le bon bâtiment, mais annoncé ailleurs : le joueur lirait le texte et irait se tromper de maison.
    source = () => data({ names: [{ kind: 'Lieu-dit habité', name: 'les Vergnes', at: FARM }, { kind: 'Lieu-dit habité', name: 'la Combe', at: go(270, 600) }] });
    t.refresh();
    await vi.waitFor(() => expect(t.grid!.data.names).toHaveLength(2));
    expect(planAction({ ...order(spot), text: 'Cachez-vous dans la maison de la Combe.' } as Action, context(t))).toMatchObject({ refused: expect.stringContaining('la Combe') as string });
  });
});

describe('analyse gardée sur le disque', () => {
  it('ne télécharge qu\'une fois, limites élargies de 500 m, et resservie à la partie suivante', async () => {
    const limits = limitsOf([play()], null);
    expect(distance([bboxOf([limits])![0], CENTER[1]], CENTER)).toBeGreaterThan(1290);
    const t = await open();
    t.need([limitsOf([play(600)], null)]);
    await open();
    expect(downloads).toHaveLength(1);
    expect(bboxOf([limitsOf([], null)])).toBeNull();
  });
  it('garde les choix de bâtiments après une nouvelle analyse, même si l\'IGN change l\'identifiant', async () => {
    const t = await open();
    expect(t.view()).toMatchObject({ buildings: 2, open: 0 });
    t.setOpen(['maison', 'inconnu'], true);
    source = () => data({ buildings: [house('renommée', destination(FARM, 0, 2)), house('nouvelle', go(270, 300))] });
    t.refresh();
    await vi.waitFor(() => expect(downloads).toHaveLength(2));
    await vi.waitFor(() => expect(t.view().status).toBe('ready'));
    expect(t.isOpen('renommée')).toBe(true);
    expect(t.isOpen('nouvelle')).toBe(false);
    // Refermé : l'ancien choix ne revient pas par sa position.
    t.setOpen(['renommée'], false);
    expect((await open()).view().open).toBe(0);
  });
  it('refuse d\'écraser des choix illisibles, mais retélécharge un terrain abîmé', async () => {
    const t = await open();
    t.setOpen(['maison'], true);
    writeFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.gz'))!), 'abîmé');
    expect((await open()).view()).toMatchObject({ status: 'ready', open: 1 });
    expect(downloads).toHaveLength(2);
    writeFileSync(join(dir, 'buildings.json'), '{');
    expect(() => new Terrain(dir, () => {})).toThrow('illisible');
  });
  it('service en panne : le dit, sans rien casser ; terrain trop grand : le refuse', async () => {
    source = () => {
      throw new Error('data.geopf.fr ne répond pas');
    };
    expect((await open()).view()).toMatchObject({ status: 'error', error: 'data.geopf.fr ne répond pas', buildings: 0 });
    expect((await open([play(9000)])).view().error).toContain('trop grand');
    expect(downloads).toHaveLength(1);
  });
});

describe('itinéraire conseillé', () => {
  it('relie les deux points demandés sur le terrain analysé', async () => {
    const { routeBetween } = await import('../terrain/positions');
    const { Grid } = await import('../terrain/grid');
    const { data } = await import('./land');
    const grid = new Grid(data());
    const [a, b] = [grid.point(grid.width * 10 + 10), grid.point(grid.width * 40 + 40)];
    const route = routeBetween(grid, a, b, new Uint8Array(grid.width * grid.height).fill(1), 25, [b]);
    expect(route?.points[0]).toEqual(a);
    expect(route?.points.at(-1)).toEqual(b);
    expect(route!.lengthM).toBeGreaterThan(0);
  });
});
