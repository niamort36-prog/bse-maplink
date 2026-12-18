import type { Affiliation } from './affiliation.js';

/**
 * Symbologie APP-6D / MIL-STD-2525D (§4.4), en SIDC numérique à 20 chiffres,
 * tel que milsymbol le dessine. Codes d'entité relevés dans les tables de
 * milsymbol (symbol set 10, unités terrestres) — rien n'est inventé : un rôle
 * sans code officiel (mitrailleur) garde le symbole infanterie.
 */
export const ROLE_ENTITY: Record<string, string> = {
  rifleman: '121100', // infanterie
  leader: '121100',
  mg: '121100', // pas d'unité « mitrailleur » en APP-6D
  recon: '121300', // reconnaissance
  sniper: '121500', // tireur d'élite
  medic: '161300', // médical
  radio: '110700', // radio
  engineer: '140700', // génie
  drone: '121900', // systèmes sans pilote
};

const IDENTITY: Record<Affiliation, string> = { friend: '3', hostile: '6', neutral: '4', unknown: '1' };

/** Échelon APP-6D (amplificateur B) selon le type d'unité. */
export const ECHELON: Record<string, string> = {
  none: '00',
  team: '11', // équipe / équipage
  squad: '12', // groupe
  section: '13', // section
  platoon: '14',
  company: '15',
};

export function sidcFor(opts: { affiliation: Affiliation; entity?: string; echelon?: string }): string {
  const entity = opts.entity ?? ROLE_ENTITY.rifleman!;
  const echelon = ECHELON[opts.echelon ?? 'none'] ?? '00';
  // version 10 · réalité 0 · identité · set 10 (unité terrestre) · statut présent 0 · QG/FT 0 · échelon · entité · modificateurs 0000
  return `100${IDENTITY[opts.affiliation]}1000${echelon}${entity}0000`;
}

/** Marshall (arbitre, D93) : police militaire (141200), identité neutre — un carré vert « MP » pour tous. */
export const MARSHAL_SIDC = sidcFor({ affiliation: 'neutral', entity: '141200' });

export const roleSidc = (role: string, affiliation: Affiliation) =>
  sidcFor({ affiliation, entity: ROLE_ENTITY[role] ?? ROLE_ENTITY.rifleman! });
