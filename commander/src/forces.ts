import { isInSubtree, type LiveMember, type LiveUnit } from '@bse/shared';
import { plain } from './emergency';
import type { CampState } from './protocol';

/*
 * De quoi le commandant dispose : type et niveau de chaque unité, effectifs, spécialistes, et comment les employer. Tout
 * vient de l'ORBAT de MapLink, tenu en direct : changer l'icône d'une unité ou le rôle d'un joueur suffit.
 */

const UNIT_KIND: Record<string, string> = { section: 'section', squad: 'groupe', team: 'équipe de feu' };
const UNIT_TYPE: Record<string, string> = { command: 'COMMANDEMENT', infantry: 'infanterie', recon: 'RECO', sniper: 'TIREURS D\'ÉLITE', medic: 'MEDIC', radio: 'RADIO', engineer: 'GÉNIE', drone: 'DRONE' };
const ROLE: Record<LiveMember['individualRole'], string | null> = { rifleman: null, leader: null, medic: 'medic', sniper: 'tireur d\'élite', mg: 'mitrailleur', radio: 'radio', engineer: 'génie', recon: 'éclaireur', drone: 'pilote de drone' };
/** Unités de soutien : elles ne comptent pas parmi celles que la manœuvre engage. */
const SUPPORT = new Set(['command', 'medic', 'radio', 'drone']);

const TYPE_USE: Record<string, string> = {
  command: 'reste en retrait, à couvert ; ni assaut, ni première ligne',
  medic: 'jamais en première ligne ni à l\'assaut : à couvert, juste derrière l\'unité engagée ou au « regroupement »',
  radio: 'reste à couvert près du gros de l\'équipe pour relayer ; ni assaut, ni observation isolée',
  drone: 'reste loin derrière, à couvert ; son drone regarde avant qu\'une autre unité avance',
  recon: 'part la première en « observation » et renseigne ; ne tient pas de position et ne mène pas l\'assaut',
  sniper: 'en « observation » ou en « appui », de loin ; jamais à l\'assaut',
  engineer: 'prépare et tient une « défense », avec une autre unité pour la couvrir',
};
const ROLE_USE: Partial<Record<LiveMember['individualRole'], string>> = {
  mg: 'a de quoi fixer : à choisir pour l\'« appui »',
  sniper: 'peut surveiller et appuyer de loin',
  recon: 'peut éclairer devant',
  medic: 'son medic reste derrière et soigne',
  drone: 'peut regarder avec son drone avant d\'avancer',
};

const nameOf = (m: LiveMember) => m.callsign || m.nickname;
const STATE: Record<LiveMember['status'], string> = { alive: '', hit: ' (touché)', medic: ' (aux soins)', out: ' (hors jeu)' };

/** Hommes d'une unité, avec ceux de ses équipes. Le commandant et les arbitres n'en sont pas. */
export function menOf(s: CampState, unitId: string): LiveMember[] {
  const units = s.live?.units ?? [];
  return (s.live?.members ?? []).filter((m) => m.membershipId !== s.profile.membershipId && !m.marshal && m.unitId !== null && isInSubtree(units, unitId, m.unitId));
}

/** « groupe, MEDIC » */
export const kindOf = (u: LiveUnit) => [UNIT_KIND[u.kind], UNIT_TYPE[u.symbol]].filter(Boolean).join(', ');

/** « spécialistes : medic Doc, mitrailleur Loup (touché) », ou rien. */
export function specialists(men: readonly LiveMember[]): string {
  const list = men.flatMap((m) => (ROLE[m.individualRole] ? [`${ROLE[m.individualRole]} ${nameOf(m)}${STATE[m.status]}`] : []));
  return list.length ? `spécialistes : ${list.join(', ')}` : '';
}

/**
 * Unités à manœuvrer : celles qui ont des hommes, sans le soutien, et sans compter un groupe en plus de ses équipes de
 * feu. Les compter toutes faisait engager trois « unités » pour un seul groupe de deux équipes.
 */
export function maneuverUnits(s: CampState): LiveUnit[] {
  const units = s.live?.units ?? [];
  const manned = units.filter((u) => menOf(s, u.id).some((m) => m.status !== 'out'));
  const fighting = manned.filter((u) => !SUPPORT.has(u.symbol));
  // Que du soutien : c'est tout de même tout ce qu'il a.
  const fit = fighting.length ? fighting : manned;
  return fit.filter((u) => !fit.some((v) => v.id !== u.id && isInSubtree(units, u.id, v.id)));
}

const FEW = 2;
const MAX_LINES = 10;

/** Emploi de chaque unité qui a une particularité : type, spécialistes, effectif. Rien à dire des autres. */
export function employment(s: CampState): string[] {
  const units = s.live?.units ?? [];
  const main = new Set(maneuverUnits(s).map((u) => u.id));
  const teamsOf = (u: LiveUnit) => units.filter((v) => v.parentId === u.id && main.has(v.id));
  const pairs = units.filter((u) => teamsOf(u).length > 1).map((u) => `${u.name} : ses équipes ${teamsOf(u).map((v) => v.name).join(' et ')} se commandent chacune par son propre ordre : l'une appuie, l'autre bouge`);
  const each = units
    .flatMap((u) => {
      const type = TYPE_USE[u.symbol];
      // Un groupe dont les équipes sont citées ne l'est que pour son type et les hommes qu'il a en propre.
      const whole = main.has(u.id) || type;
      const men = menOf(s, u.id).filter((m) => whole || m.unitId === u.id);
      if (!men.length) return [];
      const fit = men.filter((m) => m.status === 'alive');
      if (!fit.length) return !whole ? [] : [`${u.name} : personne en jeu, ne comptez pas dessus`];
      const roles = type ? [] : [...new Set(fit.map((m) => m.individualRole))].flatMap((r) => ROLE_USE[r] ?? []);
      const few = main.has(u.id) && !SUPPORT.has(u.symbol) && fit.length <= FEW ? [`${fit.length} homme${fit.length > 1 ? 's' : ''} en jeu seulement : pas d'assaut seule`] : [];
      const all = [...(type ? [type] : []), ...roles, ...few];
      return all.length ? [`${u.name}${type ? ` (${UNIT_TYPE[u.symbol]})` : ''} : ${all.join(' ; ')}`] : [];
    });
  return [...pairs, ...each].slice(0, MAX_LINES);
}

export const asksStrength = (text: string): boolean => /\b(?:disposez|effectifs?|combien (?:sommes|d hommes|de)|vos (?:hommes|unites|forces|moyens))\b/.test(plain(text));

/** Une ligne de total, comptée par le code : essayé, le modèle se trompe en additionnant lui-même les unités. */
export function strength(s: CampState): string {
  const men = (s.live?.members ?? []).filter((m) => m.membershipId !== s.profile.membershipId && !m.marshal);
  if (!men.length) return '';
  const main = maneuverUnits(s);
  const manned = (s.live?.units ?? []).filter((u) => SUPPORT.has(u.symbol) && !main.includes(u) && menOf(s, u.id).length);
  // Hommes placés dans un groupe et non dans une de ses équipes : sans eux, le détail ne fait pas le total.
  const heads = (s.live?.units ?? []).filter((u) => !SUPPORT.has(u.symbol) && !main.includes(u)).flatMap((u) => {
    const n = men.filter((m) => m.unitId === u.id && m.status === 'alive').length;
    return n ? [`${u.name} (${n})`] : [];
  });
  const list = (us: readonly LiveUnit[]) => us.map((u) => `${u.name} (${menOf(s, u.id).filter((m) => m.status === 'alive').length})`).join(', ');
  return `Total sans vous : ${men.filter((m) => m.status === 'alive').length} hommes en jeu sur ${men.length}. À manœuvrer, avec leurs hommes en jeu : ${list(main) || 'aucune'}.${heads.length ? ` Hors de leurs équipes : ${heads.join(', ')}.` : ''}${manned.length ? ` Soutien : ${list(manned)}.` : ''}`;
}
