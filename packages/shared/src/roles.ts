/**
 * Niveaux de commandement (§2). Le niveau numérique sert aux droits ; les
 * libellés sont configurables par partie (table `ranks`).
 *
 * Plus le niveau est petit, plus le rôle est élevé.
 */
export const LEVEL = {
  superadmin: 0,
  orga: 1,
  commander: 2,
  captain: 3,
  squadLeader: 4,
  player: 5,
} as const;

export type Level = (typeof LEVEL)[keyof typeof LEVEL];

/** Grades par défaut d'une nouvelle partie (niveaux 2 à 5). */
export const DEFAULT_RANKS: ReadonlyArray<{ level: Level; label: string }> = [
  { level: LEVEL.commander, label: 'Commandant' },
  { level: LEVEL.captain, label: 'Capitaine' },
  { level: LEVEL.squadLeader, label: 'Chef de groupe' },
  { level: LEVEL.player, label: 'Soldat' },
];

/**
 * Règle d'or des invitations (§2) : on n'invite qu'à un grade strictement
 * inférieur au sien. L'orga (et le super-admin) n'ont pas de limite.
 * Le périmètre (faction, branche de l'arbre) est vérifié à part, côté serveur.
 */
export function canInviteLevel(inviterLevel: number, targetLevel: number): boolean {
  if (inviterLevel <= LEVEL.orga) return true;
  return targetLevel > inviterLevel;
}

/** Rôle individuel du joueur (symbole APP-6D). Ici, sans dépendance, pour éviter les imports circulaires. */
export const INDIVIDUAL_ROLES = ['rifleman', 'leader', 'medic', 'sniper', 'mg', 'radio', 'engineer', 'recon', 'drone'] as const;
