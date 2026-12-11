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
 */
export const rooms = {
  game: (gameId: string) => `game:${gameId}`,
  orga: (gameId: string) => `game:${gameId}:orga`,
  team: (teamId: string) => `team:${teamId}`,
  unit: (unitId: string) => `unit:${unitId}`,
  command: (teamId: string) => `command:${teamId}`,
  player: (membershipId: string) => `player:${membershipId}`,
};

/**
 * Qui a le droit de voir la position et le statut d'un membre : son équipe et
 * les orgas. Les ennemis jamais, sauf révélation par un perk (phase 9).
 */
export function memberAudience(gameId: string, teamId: string | null, membershipId: string): string[] {
  return [rooms.orga(gameId), teamId ? rooms.team(teamId) : rooms.player(membershipId)];
}
