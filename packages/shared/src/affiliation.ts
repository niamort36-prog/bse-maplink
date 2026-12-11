/**
 * Affiliation vue par un joueur (§4.3). Règle fixe côté joueur : son équipe
 * est toujours BLUFOR, toute autre équipe REDFOR, quelle que soit la couleur
 * choisie par l'orga.
 */
export type Affiliation = 'friend' | 'hostile' | 'neutral' | 'unknown';

export const AFFILIATION_COLORS: Record<Affiliation, string> = {
  friend: '#4DA3FF',
  hostile: '#FF4D4D',
  neutral: '#4DCC66',
  unknown: '#FFD24D',
};

export function affiliationFor(viewerTeamId: string | null, objectTeamId: string | null): Affiliation {
  if (objectTeamId === null) return 'neutral';
  if (viewerTeamId === null) return 'unknown';
  return viewerTeamId === objectTeamId ? 'friend' : 'hostile';
}
