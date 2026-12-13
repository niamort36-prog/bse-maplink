import { z } from 'zod';
import { LEVEL } from './roles.js';
import { PERK_IDS, type PerkId } from './perks.js';

/*
 * Économie de perks (D88) : les objectifs rapportent des « points de
 * commandement » à l'équipe ; ses chefs les dépensent pour lancer des perks.
 * L'orga règle tout (gains, prix, qui dépense) et peut ajouter ou retirer des
 * points à la main. Chaque mouvement est écrit au registre (historique, replay).
 */

/** Sources de points : les objectifs déjà comptés par le serveur. D'autres s'ajouteront ici. */
export const COMMAND_SOURCES = ['flagCapture', 'rushSector', 'escortStep', 'escortArrived'] as const;
export type CommandSource = (typeof COMMAND_SOURCES)[number];

export const DEFAULT_PERK_COSTS: Record<PerkId, number> = { drone: 30, jammer: 20, satellite: 60, flagLock: 25, flagAlarm: 15, radioIntercept: 20 };
export const DEFAULT_COMMAND_REWARDS: Record<CommandSource, number> = { flagCapture: 20, rushSector: 30, escortStep: 20, escortArrived: 50 };

const points = z.number().int().min(0).max(10_000);

export const commandRulesSchema = z.object({
  enabled: z.boolean().default(false),
  /** Points de chaque équipe au départ (le solde = départ + mouvements du registre). */
  startPoints: points.default(0),
  rewards: z
    .object(Object.fromEntries(COMMAND_SOURCES.map((s) => [s, points.default(DEFAULT_COMMAND_REWARDS[s])])) as Record<CommandSource, z.ZodDefault<typeof points>>)
    .default(DEFAULT_COMMAND_REWARDS),
  costs: z.object(Object.fromEntries(PERK_IDS.map((p) => [p, points.default(DEFAULT_PERK_COSTS[p])])) as Record<PerkId, z.ZodDefault<typeof points>>).default(DEFAULT_PERK_COSTS),
  /** Grades qui dépensent (par défaut le commandant seul) : économie active, ils remplacent les grades de la dotation. */
  spendLevels: z.array(z.number().int().min(LEVEL.commander).max(LEVEL.player)).min(1).max(4).default([LEVEL.commander]),
});
export type CommandRules = z.infer<typeof commandRulesSchema>;
export const DEFAULT_COMMAND_RULES: CommandRules = commandRulesSchema.parse({});

export function commandRulesOf(raw: unknown): CommandRules {
  const parsed = commandRulesSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : DEFAULT_COMMAND_RULES;
}

/** Raison d'un mouvement : une source d'objectif, un perk lancé, ou la main de l'orga. */
export const COMMAND_REASONS = [...COMMAND_SOURCES, 'perk', 'orga'] as const;
export type CommandReason = (typeof COMMAND_REASONS)[number];

export const commandEntrySchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  delta: z.number().int(),
  reason: z.enum(COMMAND_REASONS),
  /** Perk lancé, ou note de l'orga. */
  detail: z.string(),
  at: z.string(),
});
export type CommandEntry = z.infer<typeof commandEntrySchema>;

/** Ce que voit l'appelant : sa seule équipe pour un joueur, toutes pour l'orga. */
export const commandStateSchema = z.object({
  enabled: z.boolean(),
  costs: z.record(z.string(), z.number().int()),
  spendLevels: z.array(z.number().int()),
  balances: z.array(z.object({ teamId: z.uuid(), points: z.number().int() })),
  /** Derniers mouvements, les plus récents d'abord. */
  ledger: z.array(commandEntrySchema),
});
export type CommandState = z.infer<typeof commandStateSchema>;

export const commandAdjustSchema = z.object({
  teamId: z.uuid(),
  delta: z.number().int().min(-10_000).max(10_000).refine((d) => d !== 0, 'Un mouvement de 0 point ne sert à rien.'),
  note: z.string().trim().max(120).default(''),
});

/** Prix d'un perk quand l'économie est active ; null sinon (le perk ne coûte rien). */
export function perkCost(rules: CommandRules, perkId: PerkId): number | null {
  return rules.enabled ? (rules.costs[perkId] ?? 0) : null;
}
