import { z } from 'zod';
import { frontFields } from './front.js';

/*
 * Modes de jeu (D71) : registre de règles qui s'ajoutent à une partie. L'orga
 * les active un par un. Le premier : la capture de drapeaux.
 *
 * Un drapeau est posé par l'orga, neutre (gris) ou déjà à une équipe. On le
 * capture en scannant SON QR code sur le terrain ; le serveur vérifie le code,
 * les verrous et les conditions (drapeaux à tenir avant), puis le donne à
 * l'équipe du joueur. Les QR appartiennent au compte de l'orga : imprimés une
 * fois, ils resservent d'une partie à l'autre.
 */

export const GAME_MODES = ['flags', 'escort', 'rush', 'br'] as const;
export type GameMode = (typeof GAME_MODES)[number];
export const gameModeSchema = z.enum(GAME_MODES);

/**
 * Règles du mode, pour toute la partie (D72) : grades qui peuvent capturer, et
 * délai de capture facultatif (rester dans la zone du drapeau un certain temps).
 */
export const flagRulesSchema = z.object({
  /** Niveaux (grades) autorisés à capturer : commandant 2 … joueur 5. */
  captureLevels: z.array(z.number().int().min(2).max(5)).min(1).max(4).default([2, 3, 4, 5]),
  /** Ligne de front entre les drapeaux tenus par chaque équipe, tracée sur la carte de tous (D91). */
  frontLine: z.boolean().default(false),
  ...frontFields,
  /** Niveaux dont la présence dans la zone bloque une capture adverse (délai activé). */
  contestLevels: z.array(z.number().int().min(2).max(5)).min(1).max(4).default([2, 3, 4, 5]),
  captureDelay: z
    .object({
      enabled: z.boolean().default(false),
      durationSec: z.number().int().min(5).max(1800).default(60),
      /** Diamètre de la zone du drapeau, en mètres. */
      diameter: z.number().min(5).max(500).default(30),
    })
    .default({ enabled: false, durationSec: 60, diameter: 30 }),
  scoring: z
    .object({
      enabled: z.boolean().default(false),
      /** Points de tenue (par défaut) : par drapeau tenu et par minute de jeu. 0 = pas de points de tenue. */
      holdPointsPerMin: z.number().min(0).max(1000).default(1),
      /** Bonus d'un coup à chaque prise. 0 = pas de bonus. */
      captureBonus: z.number().int().min(0).max(100_000).default(0),
      /** La valeur de chaque drapeau multiplie ses points de tenue et son bonus. */
      useFlagValues: z.boolean().default(false),
      /** Victoire au premier à ce score. */
      target: z.number().int().min(1).max(1_000_000).nullable().default(null),
      /** Victoire immédiate de l'équipe qui tient tous les drapeaux. */
      allFlagsWin: z.boolean().default(false),
      /** Fin au bout de ce temps de jeu (pauses non comptées) : l'équipe en tête gagne. */
      timeLimitMin: z.number().int().min(1).max(1440).nullable().default(null),
      /** À la victoire : prévenir seulement, ou terminer la partie. */
      onVictory: z.enum(['notify', 'end']).default('notify'),
    })
    .default({ enabled: false, holdPointsPerMin: 1, captureBonus: 0, useFlagValues: false, target: null, allFlagsWin: false, timeLimitMin: null, onVictory: 'notify' }),
});
export type FlagRules = z.infer<typeof flagRulesSchema>;
export type ScoringRules = FlagRules['scoring'];
export const DEFAULT_FLAG_RULES: FlagRules = flagRulesSchema.parse({});

/** Règles lues dans les réglages d'une partie (valeurs par défaut si absentes ou invalides). Pur. */
export function flagRulesOf(raw: unknown): FlagRules {
  const parsed = flagRulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_FLAG_RULES;
}

/** Pourquoi une capture est en pause : verrou, ennemi dans la zone, position perdue, partie en pause. */
export const CAPTURE_PAUSES = ['locked', 'contested', 'signal', 'game'] as const;
export type CapturePause = (typeof CAPTURE_PAUSES)[number];
/** Pourquoi une capture s'arrête sans aboutir. */
export const CAPTURE_CANCELS = ['left', 'signal', 'orga', 'game', 'flag', 'prerequisites'] as const;
export type CaptureCancel = (typeof CAPTURE_CANCELS)[number];

/** Capture en cours (délai activé) : progression arrêtée à `at` (heure serveur). */
export const flagCaptureSchema = z.object({
  flagId: z.uuid(),
  gameId: z.uuid(),
  teamId: z.uuid(),
  /** Le joueur qui a scanné ; son nom n'est donné qu'à son équipe et aux orgas. */
  membershipId: z.uuid().nullable(),
  by: z.string().nullable(),
  durationMs: z.number().int(),
  progressMs: z.number().int(),
  paused: z.enum(CAPTURE_PAUSES).nullable(),
  startedAt: z.string(),
  at: z.string(),
});
export type FlagCapture = z.infer<typeof flagCaptureSchema>;

export type FlagCaptureEnded = { flagId: string; teamId: string; membershipId: string | null; result: 'captured' | 'cancelled'; reason: CaptureCancel | null };

/** Progression d'une capture à l'instant `now` (horloge serveur), en millisecondes. Pur. */
export function captureProgressAt(c: Pick<FlagCapture, 'progressMs' | 'durationMs' | 'paused' | 'at'>, now: number): number {
  const run = c.paused ? 0 : Math.max(0, now - Date.parse(c.at));
  return Math.min(c.durationMs, c.progressMs + run);
}

/**
 * Une capture en cours avance-t-elle ? Le joueur hors de la zone l'annule ;
 * un verrou, un ennemi dans la zone, une position trop vieille ou la partie en
 * pause la suspendent. Pur.
 */
export function captureStep(s: { gameStatus: string; locked: boolean; capturerInside: boolean | null; enemiesInside: number }): { cancel: CaptureCancel } | { paused: CapturePause | null } {
  if (s.gameStatus !== 'running' && s.gameStatus !== 'paused') return { cancel: 'game' };
  if (s.capturerInside === false) return { cancel: 'left' };
  if (s.gameStatus === 'paused') return { paused: 'game' };
  if (s.locked) return { paused: 'locked' };
  if (s.capturerInside === null) return { paused: 'signal' };
  if (s.enemiesInside > 0) return { paused: 'contested' };
  return { paused: null };
}

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** Une liste de conditions : drapeaux à tenir avant (tous ou l'un d'eux). */
export const flagConditionSchema = z.object({
  flagIds: z.array(z.uuid()).max(20).default([]),
  mode: z.enum(['all', 'any']).default('all'),
});
export type FlagCondition = z.infer<typeof flagConditionSchema>;

/**
 * Conditions de capture (D75) : communes à toutes les équipes, sauf pour une
 * équipe qui a les siennes dans `byTeam` (deux camps face à face n'arrivent
 * pas au même drapeau par le même chemin). Une équipe absente de `byTeam`
 * suit les conditions communes.
 */
export const flagPrerequisitesSchema = flagConditionSchema.extend({
  byTeam: z.record(z.uuid(), flagConditionSchema).default({}),
});
export type FlagPrerequisites = z.infer<typeof flagPrerequisitesSchema>;
export type FlagPrerequisitesInput = z.input<typeof flagPrerequisitesSchema>;

/** Conditions telles que les règles pures les lisent (`byTeam` absent des anciennes données). */
export type PrerequisitesLike = FlagCondition & { byTeam?: Record<string, FlagCondition> };

/** Conditions qui s'appliquent à une équipe (les siennes, sinon les communes). Pur. */
export function conditionsFor(p: PrerequisitesLike, teamId: string | null): FlagCondition {
  const own = teamId ? p.byTeam?.[teamId] : undefined;
  return own ?? { flagIds: p.flagIds, mode: p.mode };
}

/** Tous les drapeaux cités dans des conditions, communes ou d'équipe. Pur. */
export function allConditionFlagIds(p: PrerequisitesLike): string[] {
  return [...new Set([...p.flagIds, ...Object.values(p.byTeam ?? {}).flatMap((c) => c.flagIds)])];
}

export const flagInputSchema = z.object({
  name: z.string().trim().min(1).max(40),
  position: lonLat,
  /** Équipe qui le tient au départ ; null = neutre. */
  ownerTeamId: z.uuid().nullable().default(null),
  /** Capture bloquée par l'orga. */
  orgaLocked: z.boolean().default(false),
  prerequisites: flagPrerequisitesSchema.default({ flagIds: [], mode: 'all', byTeam: {} }),
  /** QR réutilisable (compte de l'orga) qui sert à le capturer. */
  tagId: z.uuid().nullable().default(null),
  /** Valeur du drapeau pour le score (D76), si l'orga l'active. */
  value: z.number().int().min(1).max(100).default(1),
});
export type FlagInput = z.input<typeof flagInputSchema>;
export const flagPatchSchema = z
  .object({
    name: flagInputSchema.shape.name,
    position: lonLat,
    ownerTeamId: z.uuid().nullable(),
    orgaLocked: z.boolean(),
    prerequisites: flagPrerequisitesSchema,
    tagId: z.uuid().nullable(),
    value: flagInputSchema.shape.value.removeDefault(),
  })
  .partial();
export type FlagPatch = z.infer<typeof flagPatchSchema>;

export const flagSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  name: z.string(),
  position: lonLat,
  ownerTeamId: z.uuid().nullable(),
  orgaLocked: z.boolean(),
  prerequisites: flagPrerequisitesSchema,
  /** Orga seulement : le QR associé. Les joueurs savent juste s'il y en a un. */
  tagId: z.uuid().nullable(),
  hasQr: z.boolean(),
  value: z.number().int(),
  /** Dernière prise : qui, quand (serveur). */
  capturedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type Flag = z.infer<typeof flagSchema>;

export const captureFlagSchema = z.object({ code: z.string().trim().min(4).max(300) });
/** Réponse d'un scan : le drapeau, et la capture lancée si le délai est activé (sinon déjà pris). */
export const captureResultSchema = z.object({ flag: flagSchema, capture: flagCaptureSchema.nullable() });
export type CaptureResult = z.infer<typeof captureResultSchema>;
/* ---------- Score (D76) ---------- */

/** Pourquoi la partie est gagnée : score atteint, tous les drapeaux, temps écoulé, partie terminée par l'orga. */
export const VICTORY_REASONS = ['target', 'allFlags', 'time', 'ended'] as const;
export type VictoryReason = (typeof VICTORY_REASONS)[number];

export const scoreboardSchema = z.object({
  enabled: z.boolean(),
  scores: z.array(z.object({ teamId: z.uuid(), points: z.number() })),
  /** Temps de jeu compté (partie en cours, pauses exclues), en millisecondes. */
  playedMs: z.number().int(),
  /** Première victoire ; `teamId: null` = égalité. */
  victory: z.object({ teamId: z.uuid().nullable(), reason: z.enum(VICTORY_REASONS), at: z.string() }).nullable(),
  at: z.string(),
});
export type Scoreboard = z.infer<typeof scoreboardSchema>;

export const scoreAdjustSchema = z.object({
  teamId: z.uuid(),
  delta: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, 'Le nombre de points ne peut pas être nul.'),
  reason: z.string().trim().min(1).max(120),
});
export type ScoreAdjust = z.infer<typeof scoreAdjustSchema>;

/** Valeur d'un drapeau pour le score : 1 si l'orga n'utilise pas les valeurs. Pur. */
export const flagWorth = (flag: { value?: number }, rules: ScoringRules) => (rules.useFlagValues ? (flag.value ?? 1) : 1);

/** Points de tenue gagnés par minute par une équipe, selon les drapeaux qu'elle tient. Pur. */
export function holdRate(flags: ReadonlyArray<{ ownerTeamId: string | null; value?: number }>, teamId: string, rules: ScoringRules): number {
  return flags.reduce((sum, f) => (f.ownerTeamId === teamId ? sum + rules.holdPointsPerMin * flagWorth(f, rules) : sum), 0);
}

/** Bonus d'une prise. Pur. */
export const captureBonusOf = (flag: { value?: number }, rules: ScoringRules) => rules.captureBonus * flagWorth(flag, rules);

/** L'équipe en tête, ou null en cas d'égalité (ou sans équipe). Pur. */
export function leader(scores: ReadonlyArray<{ teamId: string; points: number }>): string | null {
  const sorted = [...scores].sort((a, b) => b.points - a.points);
  if (sorted.length === 0) return null;
  if (sorted.length > 1 && Math.floor(sorted[0]!.points) === Math.floor(sorted[1]!.points)) return null;
  return sorted[0]!.teamId;
}

/**
 * Une équipe a-t-elle gagné ? Dans l'ordre : tous les drapeaux tenus, score
 * atteint (le plus haut s'il y en a deux), temps écoulé (l'équipe en tête). Pur.
 */
export function victoryCheck(s: {
  rules: ScoringRules;
  scores: ReadonlyArray<{ teamId: string; points: number }>;
  flags: ReadonlyArray<{ ownerTeamId: string | null }>;
  playedMs: number;
}): { teamId: string | null; reason: VictoryReason } | null {
  const { rules } = s;
  if (rules.allFlagsWin && s.flags.length > 0) {
    const owner = s.flags[0]!.ownerTeamId;
    if (owner && s.flags.every((f) => f.ownerTeamId === owner)) return { teamId: owner, reason: 'allFlags' };
  }
  if (rules.target !== null) {
    const reached = s.scores.filter((x) => x.points >= rules.target!);
    if (reached.length > 0) return { teamId: leader(reached) ?? reached.sort((a, b) => b.points - a.points)[0]!.teamId, reason: 'target' };
  }
  if (rules.timeLimitMin !== null && s.playedMs >= rules.timeLimitMin * 60_000) return { teamId: leader(s.scores), reason: 'time' };
  return null;
}

/** Règles du mode et captures en cours, pour l'écran du joueur (qui ne lit pas les réglages de la partie). */
export const flagStateSchema = z.object({ rules: flagRulesSchema, captures: z.array(flagCaptureSchema), score: scoreboardSchema });
export type FlagState = z.infer<typeof flagStateSchema>;

/* ---------- QR réutilisables ---------- */

export const flagTagSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  code: z.string(),
  createdAt: z.string(),
});
export type FlagTag = z.infer<typeof flagTagSchema>;
export const flagTagInputSchema = z.object({ name: z.string().trim().min(1).max(40) });

/** Chemin du lien encodé dans le QR d'un drapeau. */
export const FLAG_QR_PATH = '/f/';
/** Alphabet des codes : pas de 0/O ni 1/I/L, lisibles à recopier. */
export const FLAG_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const FLAG_CODE_LENGTH = 10;

/** Code d'un drapeau lu dans un QR (lien `…/f/CODE`) ou tapé à la main. Pur. */
export function flagCodeFromText(text: string): string | null {
  const s = text.trim();
  const m = /\/f\/([A-Za-z0-9]{4,40})\/?(?:[?#].*)?$/.exec(s);
  const raw = m ? m[1]! : /^[A-Za-z0-9-]{4,40}$/.test(s) ? s.replace(/-/g, '') : null;
  return raw ? raw.toUpperCase() : null;
}

/* ---------- Règles pures ---------- */

export type CaptureRefusal = 'FLAG_OWN' | 'FLAG_LOCKED' | 'FLAG_PREREQUISITES';

/** Les conditions de capture sont-elles remplies pour cette équipe ? */
export function prerequisitesMet(flag: { prerequisites: PrerequisitesLike }, teamId: string, ownerOf: (flagId: string) => string | null | undefined): boolean {
  const c = conditionsFor(flag.prerequisites, teamId);
  const ids = c.flagIds.filter((id) => ownerOf(id) !== undefined);
  if (ids.length === 0) return true;
  const held = ids.filter((id) => ownerOf(id) === teamId).length;
  return c.mode === 'any' ? held > 0 : held === ids.length;
}

/**
 * Une équipe peut-elle prendre ce drapeau ? `perkLocked` : un verrou adverse
 * (perk) est actif sur lui. Ne vérifie ni le QR ni l'état de la partie.
 */
export function captureRefusal(
  flag: { ownerTeamId: string | null; orgaLocked: boolean; prerequisites: PrerequisitesLike },
  teamId: string,
  ownerOf: (flagId: string) => string | null | undefined,
  perkLocked: boolean,
): CaptureRefusal | null {
  if (flag.ownerTeamId === teamId) return 'FLAG_OWN';
  if (flag.orgaLocked || perkLocked) return 'FLAG_LOCKED';
  if (!prerequisitesMet(flag, teamId, ownerOf)) return 'FLAG_PREREQUISITES';
  return null;
}

/**
 * Une boucle dans les conditions, vue par l'une des équipes (D75) ? Chaque
 * équipe a son propre chemin : on vérifie les conditions communes, puis celles
 * de chaque équipe qui a les siennes quelque part. Pur.
 */
export function prerequisitesLoop(flags: ReadonlyArray<{ id: string; prerequisites: PrerequisitesLike }>): boolean {
  const teamIds = new Set<string | null>([null]);
  for (const f of flags) for (const id of Object.keys(f.prerequisites.byTeam ?? {})) teamIds.add(id);
  for (const team of teamIds) {
    const graph = new Map(flags.map((f) => [f.id, conditionsFor(f.prerequisites, team).flagIds]));
    if (flags.some((f) => prerequisitesCycle(f.id, graph.get(f.id) ?? [], graph))) return true;
  }
  return false;
}

/** Les conditions forment-elles une boucle (A demande B qui demande A) ? Pur. */
export function prerequisitesCycle(flagId: string, prerequisites: readonly string[], all: ReadonlyMap<string, readonly string[]>): boolean {
  const seen = new Set<string>();
  const stack = [...prerequisites];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === flagId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(all.get(id) ?? []));
  }
  return false;
}

/** Version d'un drapeau pour le replay ; `flag: null` = supprimé à cet instant. */
export const replayFlagVersionSchema = z.object({ flagId: z.uuid(), at: z.string(), flag: flagSchema.nullable() });
export type ReplayFlagVersion = z.infer<typeof replayFlagVersionSchema>;

/** Drapeaux tels qu'ils étaient à l'instant t. Pur. */
export function flagsAt(versions: readonly ReplayFlagVersion[], t: number): Flag[] {
  const last = new Map<string, ReplayFlagVersion>();
  for (const v of versions) {
    if (Date.parse(v.at) > t) continue;
    const prev = last.get(v.flagId);
    if (!prev || Date.parse(prev.at) <= Date.parse(v.at)) last.set(v.flagId, v);
  }
  return [...last.values()].flatMap((v) => (v.flag ? [v.flag] : []));
}
