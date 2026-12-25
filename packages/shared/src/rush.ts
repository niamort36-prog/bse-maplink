import { z } from 'zod';
import { frontFields } from './front.js';

/*
 * Mode « Ruée » (D87) : capture de zones par présence. L'orga prépare des
 * secteurs (zones du module de zones) dans un ordre ; les attaquants les
 * prennent un par un. La barre du secteur actif avance selon l'écart entre
 * attaquants et défenseurs présents dans la zone ; un secteur pris l'est pour
 * de bon : les défenseurs ne peuvent pas le reprendre et doivent se replacer
 * sur le suivant. Une ligne de front suit les prises. Le serveur compte tout.
 */

export const rushRulesSchema = z.object({
  /** Équipe qui attaque ; toutes les autres défendent. */
  attackerTeamId: z.uuid().nullable().default(null),
  /** Zone de départ des attaquants (facultative) : elle place la ligne de front avant la première prise. */
  baseZoneId: z.uuid().nullable().default(null),
  /**
   * Secteurs à prendre, dans l'ordre. `withPrevious` : sur la même ligne que le
   * secteur d'avant. Les secteurs d'une ligne s'attaquent en même temps, et le
   * front n'avance qu'une fois la ligne entière prise.
   */
  sectors: z.array(z.object({ zoneId: z.uuid(), withPrevious: z.boolean().default(false) })).max(15).default([]),
  /** Temps pour remplir la barre avec un seul attaquant de plus que les défenseurs. */
  captureSec: z.number().int().min(5).max(1800).default(60),
  /** Au-delà de cet écart, la barre ne va plus plus vite. */
  maxMultiplier: z.number().int().min(1).max(10).default(3),
  /** Des défenseurs plus nombreux font redescendre la barre (sinon elle s'arrête seulement). */
  defendersDrain: z.boolean().default(true),
  /** Temps de jeu au bout duquel la défense gagne (null = pas de limite). */
  timeLimitMin: z.number().int().min(1).max(1440).nullable().default(null),
  onVictory: z.enum(['notify', 'end']).default('notify'),
  ...frontFields,
});
export type RushRules = z.infer<typeof rushRulesSchema>;
export const DEFAULT_RUSH_RULES: RushRules = rushRulesSchema.parse({});

export function rushRulesOf(raw: unknown): RushRules {
  const parsed = rushRulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_RUSH_RULES;
}

export const RUSH_REASONS = ['captured', 'time', 'ended'] as const;
export type RushReason = (typeof RUSH_REASONS)[number];

/**
 * État de la Ruée, le même pour tous les joueurs : les secteurs pris, le
 * secteur actif et sa barre se voient sur le terrain. Seul l'orga reçoit le
 * nombre de joueurs de chaque camp dans la zone (`counts`).
 */
export const rushSectorStateSchema = z.object({
  zoneId: z.uuid(),
  /** Ligne du secteur (0 = la première à prendre). */
  line: z.number().int(),
  capturedAt: z.string().nullable(),
  /** Barre du secteur, de 0 à 1 (0 hors de la ligne active). */
  progress: z.number(),
  /** Les deux camps sont dans la zone et la barre ne monte pas. */
  contested: z.boolean(),
  /** Joueurs de chaque camp dans la zone : orgas seulement. */
  counts: z.object({ attackers: z.number().int(), defenders: z.number().int() }).nullable(),
});
export type RushSectorState = z.infer<typeof rushSectorStateSchema>;

/**
 * État de la Ruée, le même pour tous les joueurs : les secteurs pris, la ligne
 * à prendre et ses barres se voient sur le terrain. Seul l'orga reçoit le
 * nombre de joueurs de chaque camp dans les zones (`counts`).
 */
export const rushStateSchema = z.object({
  enabled: z.boolean(),
  attackerTeamId: z.uuid().nullable(),
  baseZoneId: z.uuid().nullable(),
  ...frontFields,
  sectors: z.array(rushSectorStateSchema),
  /** Secteurs à prendre maintenant (ceux de la ligne active encore debout). */
  active: z.array(z.uuid()),
  /** Ligne active (null : tout est pris ou partie jouée) et nombre de lignes. */
  line: z.number().int().nullable(),
  lines: z.number().int(),
  playedMs: z.number().int(),
  timeLimitMin: z.number().int().nullable(),
  victory: z.object({ side: z.enum(['attackers', 'defenders']), teamId: z.uuid().nullable(), reason: z.enum(RUSH_REASONS), at: z.string() }).nullable(),
  at: z.string(),
});
export type RushState = z.infer<typeof rushStateSchema>;

/* ---------- Règles pures ---------- */

/** Ligne de chaque secteur, dans l'ordre : une nouvelle ligne sauf `withPrevious`. Le premier ouvre toujours la ligne 0. */
export function sectorLines(sectors: readonly { withPrevious?: boolean }[]): number[] {
  let line = -1;
  return sectors.map((s, i) => (i === 0 || !s.withPrevious ? ++line : line));
}

/** Ligne active : la première qui a encore un secteur debout (null : tout est pris). */
export function activeLine(sectors: readonly { zoneId: string; withPrevious?: boolean }[], captured: ReadonlySet<string>): number | null {
  const lines = sectorLines(sectors);
  const i = sectors.findIndex((s) => !captured.has(s.zoneId));
  return i < 0 ? null : lines[i]!;
}

/** Arbitrage de l'orga : à qui donner un secteur. */
export const rushAssignSchema = z.object({ side: z.enum(['attackers', 'defenders']) });
export type RushAssign = z.infer<typeof rushAssignSchema>;

/** Secteurs à prendre maintenant : ceux de la ligne active pas encore pris. */
export function activeSectors(sectors: readonly { zoneId: string; withPrevious?: boolean }[], captured: ReadonlySet<string>): string[] {
  const lines = sectorLines(sectors);
  const line = activeLine(sectors, captured);
  return line === null ? [] : sectors.filter((s, i) => lines[i] === line && !captured.has(s.zoneId)).map((s) => s.zoneId);
}

/**
 * Ruée revue à un instant du replay (D87) : secteurs pris d'après le journal
 * (`rush_captured`, depuis la dernière remise à zéro), barres inconnues (0).
 */
export function rushAt(
  rules: (Pick<RushRules, 'attackerTeamId' | 'baseZoneId' | 'sectors'> & Partial<Pick<RushRules, 'frontZoneId' | 'frontFill'>>) | null,
  events: readonly { type: string; occurredAt: string; payload: Record<string, unknown> }[],
  t: number,
): RushState | null {
  if (!rules?.attackerTeamId || !rules.sectors.length) return null;
  const captured = new Map<string, string>();
  let victory: RushState['victory'] = null;
  for (const e of events) {
    if (Date.parse(e.occurredAt) > t) break;
    if (e.type === 'rush_reset') {
      captured.clear();
      victory = null;
    } else if (e.type === 'rush_captured' && typeof e.payload.zoneId === 'string') captured.set(e.payload.zoneId, e.occurredAt);
    else if (e.type === 'rush_returned' && typeof e.payload.zoneId === 'string') captured.delete(e.payload.zoneId);
    else if (e.type === 'rush_victory') {
      const p = e.payload as { side?: 'attackers' | 'defenders'; teamId?: string | null; reason?: RushReason };
      if (p.side && p.reason) victory = { side: p.side, teamId: p.teamId ?? null, reason: p.reason, at: e.occurredAt };
    }
  }
  const lines = sectorLines(rules.sectors);
  const done = new Set(captured.keys());
  const line = victory ? null : activeLine(rules.sectors, done);
  return {
    enabled: true,
    attackerTeamId: rules.attackerTeamId,
    baseZoneId: rules.baseZoneId,
    frontZoneId: rules.frontZoneId ?? null,
    frontFill: rules.frontFill ?? 0,
    sectors: rules.sectors.map((s, i) => ({ zoneId: s.zoneId, line: lines[i]!, capturedAt: captured.get(s.zoneId) ?? null, progress: 0, contested: false, counts: null })),
    active: victory ? [] : activeSectors(rules.sectors, done),
    line,
    lines: lines.length ? lines.at(-1)! + 1 : 0,
    playedMs: 0,
    timeLimitMin: null,
    victory,
    at: new Date(t).toISOString(),
  };
}

/**
 * Un pas de la boucle (D87) : la barre avance de `dt / captureSec` fois l'écart
 * (plafonné) quand les attaquants sont plus nombreux, recule de même quand les
 * défenseurs le sont (si `defendersDrain`), et ne bouge pas à égalité ou zone vide.
 */
export function advanceRush(
  progress: number,
  s: { attackers: number; defenders: number; dtMs: number; captureSec: number; maxMultiplier: number; defendersDrain: boolean; canProgress: boolean },
): { progress: number; captured: boolean; contested: boolean } {
  const net = s.attackers - s.defenders;
  const contested = s.attackers > 0 && s.defenders > 0 && net <= 0;
  if (!s.canProgress || net === 0) return { progress, captured: false, contested };
  const speed = Math.min(Math.abs(net), s.maxMultiplier) * (s.dtMs / (s.captureSec * 1000));
  if (net > 0) {
    const next = Math.min(1, progress + speed);
    return { progress: next >= 1 ? 1 : next, captured: next >= 1, contested };
  }
  return { progress: s.defendersDrain ? Math.max(0, progress - speed) : progress, captured: false, contested };
}
