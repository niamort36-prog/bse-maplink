import { z } from 'zod';

/*
 * Mode « escorte » (D77). L'orga désigne un joueur (l'escorté) ; son équipe
 * doit l'amener dans une zone d'arrivée, en passant éventuellement par des
 * zones d'étape, dans un ordre imposé ou non. Chaque zone peut demander d'y
 * rester un temps donné : en sortir met l'avancement en pause, il reprend au
 * retour. Les zones sont celles du module de zones ; l'escorte n'en garde que
 * les identifiants. Le serveur compte tout.
 */

export const escortStepSchema = z.object({
  zoneId: z.uuid(),
  /** Temps à passer dans la zone pour la valider (0 = y entrer suffit). */
  holdSec: z.number().int().min(0).max(3600).default(0),
  /** Prévenir les équipes adverses quand l'escorté y entre. */
  alertEnemies: z.boolean().default(true),
  /**
   * Alerter quand le temps à tenir est écoulé (étape validée). Même public que
   * l'entrée : l'équipe qui escorte, les adversaires si `alertEnemies`, l'orga.
   */
  alertDone: z.boolean().default(false),
});
export type EscortStep = z.infer<typeof escortStepSchema>;

export const escortRulesSchema = z.object({
  /** L'escorté ; son équipe est l'équipe qui escorte. */
  vipMembershipId: z.uuid().nullable().default(null),
  /** Étapes ; la dernière est l'arrivée, validée une fois toutes les autres faites. */
  steps: z.array(escortStepSchema).max(10).default([]),
  /** Étapes dans l'ordre de la liste (sinon dans n'importe quel ordre, l'arrivée toujours en dernier). */
  ordered: z.boolean().default(true),
  /** L'avancement s'arrête quand l'escorté est touché (ou hors jeu). */
  pauseWhenHit: z.boolean().default(true),
  /** L'escorté « hors jeu » : la défense gagne. */
  vipOutLoses: z.boolean().default(false),
  /** Temps de jeu (pauses exclues) au bout duquel la défense gagne. */
  timeLimitMin: z.number().int().min(1).max(1440).nullable().default(null),
  onVictory: z.enum(['notify', 'end']).default('notify'),
});
export type EscortRules = z.infer<typeof escortRulesSchema>;
export const DEFAULT_ESCORT_RULES: EscortRules = escortRulesSchema.parse({});

export function escortRulesOf(raw: unknown): EscortRules {
  const parsed = escortRulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_ESCORT_RULES;
}

export const ESCORT_REASONS = ['arrived', 'vipOut', 'time', 'ended'] as const;
export type EscortReason = (typeof ESCORT_REASONS)[number];
/** Pourquoi l'avancement ne progresse pas : hors zone, escorté touché, position perdue, partie en pause. */
export const ESCORT_PAUSES = ['outside', 'hit', 'signal', 'game'] as const;
export type EscortPause = (typeof ESCORT_PAUSES)[number];

/**
 * État de l'escorte vu par l'appelant. L'équipe qui escorte et les orgas voient
 * tout ; les adversaires ne voient ni l'escorté ni l'avancement, seulement les
 * étapes faites dont l'entrée leur est annoncée (`done: null` = inconnu).
 */
export const escortStateSchema = z.object({
  enabled: z.boolean(),
  attackerTeamId: z.uuid().nullable(),
  vip: z.object({ membershipId: z.uuid(), name: z.string() }).nullable(),
  ordered: z.boolean(),
  steps: z.array(
    z.object({
      zoneId: z.uuid(),
      holdMs: z.number().int(),
      alertEnemies: z.boolean(),
      done: z.boolean().nullable(),
      progressMs: z.number().int().nullable(),
    }),
  ),
  /** Zone où l'avancement compte (ou compterait) en ce moment ; équipe qui escorte et orgas. */
  current: z.uuid().nullable(),
  paused: z.enum(ESCORT_PAUSES).nullable(),
  playedMs: z.number().int(),
  timeLimitMin: z.number().int().nullable(),
  victory: z
    .object({ side: z.enum(['attackers', 'defenders']), teamId: z.uuid().nullable(), reason: z.enum(ESCORT_REASONS), at: z.string() })
    .nullable(),
  at: z.string(),
});
export type EscortState = z.infer<typeof escortStateSchema>;

/* ---------- Règles pures ---------- */

/** Étapes qui peuvent compter maintenant : la suivante (dans l'ordre) ou toutes les restantes ; l'arrivée en dernier. */
export function eligibleSteps(steps: readonly { zoneId: string }[], done: ReadonlySet<string>, ordered: boolean): string[] {
  if (steps.length === 0) return [];
  const final = steps[steps.length - 1]!.zoneId;
  const waypoints = steps.slice(0, -1).filter((s) => !done.has(s.zoneId));
  if (waypoints.length === 0) return done.has(final) ? [] : [final];
  return ordered ? [waypoints[0]!.zoneId] : waypoints.map((s) => s.zoneId);
}

export interface EscortProgress {
  /** Temps passé dans chaque zone d'étape (ms), gardé quand l'escorté en sort. */
  progress: Record<string, number>;
  done: string[];
  /** Zones d'étape où l'escorté se trouvait au dernier passage (pour annoncer les entrées). */
  inside: string[];
}

/**
 * Un pas de la boucle (D77). `insideZoneIds` : zones d'étape où se trouve
 * l'escorté (null = position inconnue) ; `canProgress` : partie en cours et
 * escorté en état d'avancer. Renvoie le nouvel état, les zones où il vient
 * d'entrer, celles validées, et l'arrivée. Pur.
 */
export function advanceEscort(
  prev: EscortProgress,
  s: { steps: readonly EscortStep[]; ordered: boolean; insideZoneIds: readonly string[] | null; canProgress: boolean; dtMs: number },
): { next: EscortProgress; entered: string[]; completed: string[]; arrived: boolean; current: string | null } {
  const done = new Set(prev.done);
  const progress = { ...prev.progress };
  const inside = s.insideZoneIds ?? [];
  const entered = inside.filter((id) => !prev.inside.includes(id));
  const completed: string[] = [];
  const eligible = eligibleSteps(s.steps, done, s.ordered);
  // Une seule zone avance à la fois : la première admissible où il se trouve.
  const current = eligible.find((id) => inside.includes(id)) ?? null;
  if (current && s.canProgress) {
    const step = s.steps.find((x) => x.zoneId === current)!;
    progress[current] = Math.min(step.holdSec * 1000, (progress[current] ?? 0) + s.dtMs);
    if (progress[current]! >= step.holdSec * 1000) {
      done.add(current);
      completed.push(current);
    }
  }
  const final = s.steps.at(-1)?.zoneId;
  return {
    next: { progress, done: [...done], inside: s.insideZoneIds === null ? prev.inside : [...inside] },
    entered: s.insideZoneIds === null ? [] : entered,
    completed,
    arrived: final !== undefined && completed.includes(final),
    current,
  };
}
