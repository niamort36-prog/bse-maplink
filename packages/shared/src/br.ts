import { z } from 'zod';
import { gridLayout, gridLetters, type GridLayout } from './grid.js';

/*
 * Mode « Battle Royale » (D99) : le dernier joueur (solo) ou la dernière équipe
 * encore en jeu gagne. La zone de jeu se réduit avec le temps : un cercle qui se
 * referme par paliers, ou un quadrillage dont les carrés se verrouillent. Rester
 * hors zone plus longtemps que la tolérance élimine. Le serveur arbitre tout ;
 * la géométrie se recalcule partout (carte, serveur, replay) avec ces fonctions
 * pures à partir des règles, de la graine tirée au départ et du temps de jeu.
 */

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const BR_SHAPES = ['circle', 'grid'] as const;
export type BrShape = (typeof BR_SHAPES)[number];

export const brRulesSchema = z.object({
  /** Chacun pour soi : les joueurs d'une même équipe ne se voient plus et chacun compte seul. */
  solo: z.boolean().default(false),
  shape: z.enum(BR_SHAPES).default('circle'),
  /** Avant que la zone ne bouge (temps de jeu, minutes). */
  startDelayMin: z.number().min(0).max(240).default(5),

  /* Cercle */
  /** Centre de départ (null : centre de l'emprise de la partie). */
  center: lonLat.nullable().default(null),
  startRadiusM: z.number().int().min(20).max(20_000).default(600),
  endRadiusM: z.number().int().min(0).max(10_000).default(30),
  /** Nombre de resserrements, du rayon de départ au rayon final. */
  phases: z.number().int().min(1).max(10).default(4),
  /** Durée d'un resserrement, puis pause avant le suivant (minutes). */
  shrinkMin: z.number().min(0.5).max(120).default(3),
  holdMin: z.number().min(0).max(120).default(5),
  /** Le cercle suivant se tire au hasard à l'intérieur du précédent (sinon même centre). */
  drift: z.boolean().default(true),

  /* Quadrillage */
  /** Quadrillage (zone de type « grid », D58) dont les carrés se verrouillent. */
  gridZoneId: z.uuid().nullable().default(null),
  /** Un verrouillage toutes les N minutes, de tant de carrés. */
  lockEveryMin: z.number().min(0.5).max(120).default(5),
  cellsPerLock: z.number().int().min(1).max(50).default(2),
  /** Des bords vers le dernier carré, ou au hasard. */
  lockOrder: z.enum(['edges', 'random']).default('edges'),
  /** Carrés jamais verrouillés (la zone finale). */
  keepCells: z.number().int().min(1).max(50).default(1),

  /** Annonce avant chaque resserrement ou verrouillage (secondes). */
  warnSec: z.number().int().min(0).max(900).default(60),
  /** Tolérance hors zone avant l'élimination (secondes). */
  graceSec: z.number().int().min(0).max(900).default(30),
  onVictory: z.enum(['end', 'notify']).default('end'),
  /** Les joueurs voient combien de joueurs (ou d'équipes) restent en jeu. */
  showAlive: z.boolean().default(true),
  /** Chaque élimination est annoncée à tous les joueurs, avec le nom de l'éliminé. */
  announceEliminations: z.boolean().default(true),
});
export type BrRules = z.infer<typeof brRulesSchema>;
export const DEFAULT_BR_RULES: BrRules = brRulesSchema.parse({});

export function brRulesOf(raw: unknown): BrRules {
  const parsed = brRulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_BR_RULES;
}

export const BR_ELIMINATION_REASONS = ['zone', 'declared', 'orga'] as const;
export type BrEliminationReason = (typeof BR_ELIMINATION_REASONS)[number];
export const BR_VICTORY_REASONS = ['last', 'none', 'ended'] as const;
export type BrVictoryReason = (typeof BR_VICTORY_REASONS)[number];

/** Le quadrillage choisi, tel que la carte le dessine (rectangle et taille des carrés). */
export const brGridSchema = z.object({ ring: z.array(lonLat).min(4), size: z.number() });
export type BrGrid = z.infer<typeof brGridSchema>;

/**
 * État du Battle Royale. La géométrie n'y est pas : chacun la recalcule avec
 * `circleAt` / `lockedCells` (règles, graine, temps de jeu). Les joueurs ne
 * reçoivent que des effectifs ; la liste des éliminés et des joueurs hors zone
 * est pour les orgas (`members`).
 */
export const brStateSchema = z.object({
  enabled: z.boolean(),
  rules: brRulesSchema,
  /** Centre utilisé si les règles n'en donnent pas (emprise de la partie). */
  defaultCenter: lonLat.nullable(),
  grid: brGridSchema.nullable(),
  /** Tirée au premier pas de jeu (null : pas encore commencé). */
  seed: z.number().int().nullable(),
  playedMs: z.number().int(),
  /** La partie tourne : le temps de jeu avance depuis `at`. */
  running: z.boolean(),
  /** Camps (joueurs en solo, équipes sinon) au départ et encore en jeu. */
  /** Effectifs : null pour un joueur quand l'orga les cache (`showAlive`). */
  sides: z.number().int().nullable(),
  aliveSides: z.number().int().nullable(),
  alivePlayers: z.number().int().nullable(),
  /** Orgas seulement : chaque participant, éliminé ou hors zone. */
  members: z
    .array(
      z.object({
        membershipId: z.uuid(),
        teamId: z.uuid().nullable(),
        eliminatedAt: z.string().nullable(),
        reason: z.enum(BR_ELIMINATION_REASONS).nullable(),
        /** Hors zone : secondes restantes avant l'élimination. */
        outsideLeftSec: z.number().nullable(),
      }),
    )
    .nullable(),
  /** Le joueur qui demande (route seulement) : éliminé, ou hors zone jusqu'à quand. */
  me: z.object({ eliminated: z.boolean(), eliminateAt: z.string().nullable() }).nullable(),
  victory: z
    .object({ teamId: z.uuid().nullable(), membershipId: z.uuid().nullable(), name: z.string().nullable(), reason: z.enum(BR_VICTORY_REASONS), at: z.string() })
    .nullable(),
  at: z.string(),
});
export type BrState = z.infer<typeof brStateSchema>;

/** Avertissement envoyé au seul joueur concerné : hors zone, et l'heure de son élimination. */
export const brWarningSchema = z.object({ outside: z.boolean(), eliminateAt: z.string().nullable(), graceSec: z.number().int() });
export type BrWarning = z.infer<typeof brWarningSchema>;

/** Remettre un joueur en jeu (orga). */
export const brReviveSchema = z.object({ membershipId: z.uuid() });

/* ---------- Hasard reproductible ---------- */

/** Générateur pseudo-aléatoire (mulberry32) : la même graine donne la même partie partout. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const M_PER_DEG_LAT = 110_574;
const mPerDegLon = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

/** Distance au sol en mètres (approximation plane, largement suffisante à l'échelle d'un terrain). */
export function distanceM(a: readonly [number, number], b: readonly [number, number]): number {
  const dx = (b[0] - a[0]) * mPerDegLon((a[1] + b[1]) / 2);
  const dy = (b[1] - a[1]) * M_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

/* ---------- Cercle ---------- */

export type BrCircle = { center: [number, number]; radius: number };

/** Les cercles successifs (départ, puis un par resserrement), tirés une fois pour toutes avec la graine. */
export function brCircles(rules: BrRules, center: [number, number], seed: number): BrCircle[] {
  const rnd = seededRandom(seed);
  const end = Math.min(rules.endRadiusM, rules.startRadiusM);
  const out: BrCircle[] = [{ center, radius: rules.startRadiusM }];
  for (let k = 1; k <= rules.phases; k++) {
    const prev = out[k - 1]!;
    const radius = rules.startRadiusM - ((rules.startRadiusM - end) * k) / rules.phases;
    let c = prev.center;
    if (rules.drift) {
      // Le nouveau cercle reste entier dans l'ancien : décalage d'au plus la différence des rayons.
      const d = (prev.radius - radius) * Math.sqrt(rnd());
      const a = rnd() * 2 * Math.PI;
      c = [prev.center[0] + (d * Math.cos(a)) / mPerDegLon(prev.center[1]), prev.center[1] + (d * Math.sin(a)) / M_PER_DEG_LAT];
    }
    out.push({ center: c, radius });
  }
  return out;
}

export type BrCircleAt = {
  current: BrCircle;
  /** Le cercle visé (à atteindre au prochain resserrement), null une fois au bout. */
  next: BrCircle | null;
  /** Resserrement en cours. */
  shrinking: boolean;
  /** Resserrements terminés. */
  phase: number;
  /** Prochain changement : début ou fin d'un resserrement (temps de jeu, ms), null à la fin. */
  nextChangeMs: number | null;
};

/**
 * Le cercle au temps de jeu `playedMs`. Phase k : resserrement de `shrinkMin`
 * à partir de T_k, puis pause de `holdMin` ; T_0 = `startDelayMin`.
 */
export function circleAt(rules: BrRules, center: [number, number], seed: number, playedMs: number): BrCircleAt {
  const circles = brCircles(rules, center, seed);
  const shrink = rules.shrinkMin * 60_000;
  const cycle = shrink + rules.holdMin * 60_000;
  const t = playedMs - rules.startDelayMin * 60_000;
  if (t < 0) return { current: circles[0]!, next: circles[1] ?? null, shrinking: false, phase: 0, nextChangeMs: rules.startDelayMin * 60_000 };
  const k = Math.floor(t / cycle);
  if (k >= rules.phases) return { current: circles.at(-1)!, next: null, shrinking: false, phase: rules.phases, nextChangeMs: null };
  const into = t - k * cycle;
  const start = rules.startDelayMin * 60_000 + k * cycle;
  const a = circles[k]!;
  const b = circles[k + 1]!;
  if (into < shrink) {
    const f = into / shrink;
    return {
      current: { center: [a.center[0] + (b.center[0] - a.center[0]) * f, a.center[1] + (b.center[1] - a.center[1]) * f], radius: a.radius + (b.radius - a.radius) * f },
      next: b,
      shrinking: true,
      phase: k,
      nextChangeMs: start + shrink,
    };
  }
  return { current: b, next: circles[k + 2] ?? null, shrinking: false, phase: k + 1, nextChangeMs: k + 1 < rules.phases ? start + cycle : null };
}

/* ---------- Quadrillage ---------- */

export type BrCell = { name: string; col: number; row: number };

export function gridCells(g: GridLayout): BrCell[] {
  const cells: BrCell[] = [];
  for (let row = 0; row < g.rows; row++) for (let col = 0; col < g.cols; col++) cells.push({ name: `${gridLetters(col)}${row + 1}`, col, row });
  return cells;
}

/**
 * Ordre de verrouillage, tiré une fois avec la graine. « edges » : un dernier
 * carré au hasard (plutôt vers le milieu), puis du plus loin au plus proche de
 * lui (au hasard à distance égale) ; « random » : au hasard. Les `keepCells`
 * derniers ne se verrouillent jamais.
 */
export function lockOrder(rules: BrRules, g: GridLayout, seed: number): { order: string[]; kept: string[] } {
  const rnd = seededRandom(seed);
  const cells = gridCells(g);
  const keep = Math.min(rules.keepCells, cells.length);
  if (rules.lockOrder === 'random') {
    const shuffled = cells.map((c) => ({ c, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.c.name);
    return { order: shuffled.slice(0, cells.length - keep), kept: shuffled.slice(cells.length - keep) };
  }
  // Dernier carré tiré dans la moitié centrale du quadrillage.
  const pick = (n: number) => Math.min(n - 1, Math.floor(n / 4 + rnd() * Math.max(1, n / 2)));
  const fc = pick(g.cols);
  const fr = pick(g.rows);
  const ranked = cells
    .map((c) => ({ name: c.name, d: Math.hypot(c.col - fc, c.row - fr), k: rnd() }))
    .sort((a, b) => b.d - a.d || a.k - b.k)
    .map((x) => x.name);
  return { order: ranked.slice(0, cells.length - keep), kept: ranked.slice(cells.length - keep) };
}

export type BrGridAt = {
  layout: GridLayout;
  locked: string[];
  /** Prochains carrés à se verrouiller, et quand (temps de jeu, ms). */
  next: string[];
  nextChangeMs: number | null;
};

/** Carrés verrouillés au temps de jeu `playedMs` : un lot toutes les `lockEveryMin` après le délai de départ. */
export function lockedCells(rules: BrRules, grid: BrGrid, seed: number, playedMs: number): BrGridAt {
  const layout = gridLayout(grid.ring, grid.size);
  const { order } = lockOrder(rules, layout, seed);
  const every = rules.lockEveryMin * 60_000;
  const t = playedMs - rules.startDelayMin * 60_000;
  const steps = t < 0 ? 0 : Math.floor(t / every) + 1;
  const n = Math.min(order.length, steps * rules.cellsPerLock);
  const next = order.slice(n, n + rules.cellsPerLock);
  return { layout, locked: order.slice(0, n), next, nextChangeMs: next.length ? rules.startDelayMin * 60_000 + steps * every : null };
}

/** Le point est-il dans la zone de jeu ? Hors du quadrillage compte comme hors zone. */
export function insideGrid(at: BrGridAt, lon: number, lat: number): boolean {
  const g = at.layout;
  const col = Math.floor((lon - g.west) / g.dLon);
  const row = Math.floor((g.north - lat) / g.dLat);
  if (col < 0 || row < 0 || col >= g.cols || row >= g.rows) return false;
  return !at.locked.includes(`${gridLetters(col)}${row + 1}`);
}

export function insideCircle(c: BrCircle, lon: number, lat: number): boolean {
  return distanceM(c.center, [lon, lat]) <= c.radius;
}

/** La zone de jeu au temps `playedMs`, prête à tester un point (null : rien à tester, règles incomplètes). */
export function brZoneAt(
  s: Pick<BrState, 'rules' | 'defaultCenter' | 'grid' | 'seed'>,
  playedMs: number,
): { kind: 'circle'; at: BrCircleAt } | { kind: 'grid'; at: BrGridAt } | null {
  if (s.seed === null) return null;
  if (s.rules.shape === 'grid') return s.grid ? { kind: 'grid', at: lockedCells(s.rules, s.grid, s.seed, playedMs) } : null;
  const center = s.rules.center ?? s.defaultCenter;
  return center ? { kind: 'circle', at: circleAt(s.rules, center as [number, number], s.seed, playedMs) } : null;
}

export function insideBrZone(zone: NonNullable<ReturnType<typeof brZoneAt>>, lon: number, lat: number): boolean {
  return zone.kind === 'circle' ? insideCircle(zone.at.current, lon, lat) : insideGrid(zone.at, lon, lat);
}

/** Temps de jeu « maintenant » vu de l'appareil : il avance depuis `at` tant que la partie tourne. */
export function brPlayedNow(s: Pick<BrState, 'playedMs' | 'running' | 'at'>, now = Date.now()): number {
  return s.playedMs + (s.running ? Math.max(0, now - Date.parse(s.at)) : 0);
}

/* ---------- Victoire ---------- */

/**
 * Camps encore en jeu : chaque participant en solo, chaque équipe sinon. Il faut
 * au moins deux camps au départ pour qu'il y ait un gagnant.
 */
export function brSides(
  members: readonly { membershipId: string; teamId: string | null; eliminated: boolean }[],
  solo: boolean,
): { sides: number; alive: string[] } {
  const key = (m: { membershipId: string; teamId: string | null }) => (solo ? m.membershipId : (m.teamId ?? m.membershipId));
  const all = new Set(members.map(key));
  const alive = new Set(members.filter((m) => !m.eliminated).map(key));
  return { sides: all.size, alive: [...alive] };
}

/**
 * Battle Royale revu à un instant du replay : graine et départ d'après le journal
 * (`br_started`), temps de jeu = temps passé « en cours » depuis (`game_status`),
 * éliminations (`br_eliminated` / `br_revived`) et victoire.
 */
export function brAt(
  base: { rules: BrRules; defaultCenter: [number, number] | null; grid: BrGrid | null } | null,
  events: readonly { type: string; occurredAt: string; payload: Record<string, unknown> }[],
  t: number,
): (BrState & { eliminated: string[] }) | null {
  if (!base) return null;
  let seed: number | null = null;
  let startedAt = 0;
  let running = false;
  let playedMs = 0;
  let mark = 0;
  let victory: BrState['victory'] = null;
  const eliminated = new Set<string>();
  for (const e of events) {
    const at = Date.parse(e.occurredAt);
    if (at > t) break;
    if (e.type === 'game_status') {
      const st = e.payload.status;
      if (running && seed !== null) playedMs += at - Math.max(mark, startedAt);
      running = st === 'running';
      mark = at;
    } else if (e.type === 'br_started' && typeof e.payload.seed === 'number') {
      seed = e.payload.seed;
      startedAt = at;
      playedMs = typeof e.payload.playedMs === 'number' ? e.payload.playedMs : 0;
      mark = at;
      eliminated.clear();
      victory = null;
    } else if (e.type === 'br_reset') {
      seed = null;
      eliminated.clear();
      victory = null;
    } else if (e.type === 'br_eliminated' && typeof e.payload.membershipId === 'string') eliminated.add(e.payload.membershipId);
    else if (e.type === 'br_revived' && typeof e.payload.membershipId === 'string') eliminated.delete(e.payload.membershipId);
    else if (e.type === 'br_victory') {
      const p = e.payload as { teamId?: string | null; membershipId?: string | null; name?: string | null; reason?: BrVictoryReason };
      if (p.reason) victory = { teamId: p.teamId ?? null, membershipId: p.membershipId ?? null, name: p.name ?? null, reason: p.reason, at: e.occurredAt };
    }
  }
  if (seed === null) return null;
  // La zone s'arrête à la victoire.
  const end = victory ? Math.min(t, Date.parse(victory.at)) : t;
  if (running) playedMs += Math.max(0, end - Math.max(mark, startedAt));
  return {
    enabled: true,
    rules: base.rules,
    defaultCenter: base.defaultCenter,
    grid: base.grid,
    seed,
    playedMs,
    running: false,
    sides: 0,
    aliveSides: 0,
    alivePlayers: 0,
    members: null,
    me: null,
    victory,
    at: new Date(t).toISOString(),
    eliminated: [...eliminated],
  };
}
