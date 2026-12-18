/**
 * Rooms Socket.IO. Elles SONT le cloisonnement (DECISIONS D3) : une donnée
 * n'est émise que dans les rooms autorisées à la voir, jamais filtrée côté client.
 *
 *   game:<id>        tous les membres et orgas (statut de la partie)
 *   game:<id>:orga   orgas (vue omnisciente)
 *   team:<id>        membres d'une équipe
 *   unit:<id>        membres de l'unité ET de ses sous-unités (on rejoint la room
 *                    de son unité et de toutes ses unités parentes)
 *   command:<team>   commandement d'une équipe (commandant et capitaines)
 *   player:<id>      un membre (alertes et messages ciblés)
 *   game:<id>:marshal Marshalls (D93) : ils sont AUSSI dans la room orga (vue omnisciente) ;
 *                    ce qui ne les regarde pas (chat des équipes, ordres) part avec .except(marshal)
 */
/** Parties en Battle Royale solo (D99), tenues à jour par BrService : lues à chaque émission de position. */
export const soloGames = new Set<string>();

export const rooms = {
  game: (gameId: string) => `game:${gameId}`,
  orga: (gameId: string) => `game:${gameId}:orga`,
  team: (teamId: string) => `team:${teamId}`,
  unit: (unitId: string) => `unit:${unitId}`,
  command: (teamId: string) => `command:${teamId}`,
  player: (membershipId: string) => `player:${membershipId}`,
  marshal: (gameId: string) => `game:${gameId}:marshal`,
};

/**
 * Qui a le droit de voir la position et le statut d'un membre : son équipe et
 * les orgas. Les ennemis jamais, sauf révélation par un perk (phase 9).
 */
export function memberAudience(gameId: string, teamId: string | null, membershipId: string, visibleToAll = false): string[] {
  // Un Marshall rendu visible (D93) se montre à toute la partie.
  if (visibleToAll) return [rooms.game(gameId), rooms.orga(gameId), rooms.player(membershipId)];
  // Battle Royale en solo (D99) : chacun pour soi, les coéquipiers ne se voient plus.
  if (soloGames.has(gameId)) return [rooms.orga(gameId), rooms.player(membershipId)];
  return [rooms.orga(gameId), teamId ? rooms.team(teamId) : rooms.player(membershipId)];
}

/** Un Marshall visible : seul cas où une position part à toute la partie. */
export const visibleMarshal = (p: { marshal?: boolean; marshalVisible?: boolean }) => Boolean(p.marshal && p.marshalVisible);
