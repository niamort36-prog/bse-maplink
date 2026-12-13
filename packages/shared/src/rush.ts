import { z } from 'zod';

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
  /** Secteurs à prendre, dans l'ordre. */
  sectors: z.array(z.object({ zoneId: z.uuid() })).max(15).default([]),
  /** Temps pour remplir la barre avec un seul attaquant de plus que les défenseurs. */
  captureSec: z.number().int().min(5).max(1800).default(60),
  /** Au-delà de cet écart, la barre ne va plus plus vite. */
  maxMultiplier: z.number().int().min(1).max(10).default(3),
  /** Des défenseurs plus nombreux font redescendre la barre (sinon elle s'arrête seulement). */
  defendersDrain: z.boolean().default(true),
  /** Temps de jeu au bout duquel la défense gagne (null = pas de limite). */
  timeLimitMin: z.number().int().min(1).max(1440).nullable().default(null),
  onVictory: z.enum(['notify', 'end']).default('notify'),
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
export const rushStateSchema = z.object({
  enabled: z.boolean(),
  attackerTeamId: z.uuid().nullable(),
  baseZoneId: z.uuid().nullable(),
  sectors: z.array(z.object({ zoneId: z.uuid(), capturedAt: z.string().nullable() })),
  /** Secteur à prendre maintenant. */
  current: z.uuid().nullable(),
  /** Barre du secteur actif, de 0 à 1. */
  progress: z.number(),
  /** Les deux camps sont dans la zone et la barre ne bouge pas, ou recule. */
  contested: z.boolean(),
  counts: z.object({ attackers: z.number().int(), defenders: z.number().int() }).nullable(),
  playedMs: z.number().int(),
  timeLimitMin: z.number().int().nullable(),
  victory: z.object({ side: z.enum(['attackers', 'defenders']), teamId: z.uuid().nullable(), reason: z.enum(RUSH_REASONS), at: z.string() }).nullable(),
  at: z.string(),
});
export type RushState = z.infer<typeof rushStateSchema>;

/* ---------- Règles pures ---------- */

/** Secteur actif : le premier pas encore pris. */
export function currentSector(sectors: readonly { zoneId: string }[], captured: ReadonlySet<string>): string | null {
  return sectors.find((s) => !captured.has(s.zoneId))?.zoneId ?? null;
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
