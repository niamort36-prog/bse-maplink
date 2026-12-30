import { isInSubtree, type LiveMember, type LiveUnit } from '@bse/shared';
import { plain } from './emergency';
import { fatigueLabel, TIRED } from './fatigue';
import type { CampState } from './protocol';
import { orderProblem, ownerText, peers } from './sharing';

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

/** Hommes d'une unité, avec ceux de ses équipes. Les commandants et les arbitres n'en sont pas. */
export function menOf(s: CampState, unitId: string): LiveMember[] {
  // Ce n'est pas une équipe de combat : ses hommes se comptent dans ses équipes.
  if (ownUnit(s, unitId)) return [];
  const units = s.live?.units ?? [];
  const chiefs = new Set(peers(s).map((m) => m.membershipId));
  return (s.live?.members ?? []).filter((m) => m.membershipId !== s.profile.membershipId && !chiefs.has(m.membershipId) && !m.marshal && m.unitId !== null && isInSubtree(units, unitId, m.unitId));
}

/** Hommes annoncés par la squad qui n'ont pas l'application, avec ceux de ses équipes. */
export function extraOf(s: CampState, unitId: string): number {
  if (ownUnit(s, unitId)) return 0;
  const told = s.squads?.[unitId]?.count;
  const below = (s.live?.units ?? []).filter((u) => u.parentId === unitId).reduce((n, u) => n + extraOf(s, u.id), 0);
  return Math.max(0, below, told === undefined ? 0 : told - menOf(s, unitId).length);
}
/** « effectif annoncé 8, dont 7 sans l'application », ou rien. */
export function squadText(s: CampState, unitId: string): string {
  const q = s.squads?.[unitId];
  if (q?.count === undefined) return '';
  const extra = extraOf(s, unitId);
  return `EFFECTIF RÉEL annoncé par ${q.by} : ${q.count}${extra ? `, dont ${extra} sans l'application, avec lui sur le terrain` : ''}, rapport « ${q.text} »`;
}
/** Hommes en jeu : ceux de l'application, plus ceux qu'elle ne montre pas. */
const fitOf = (s: CampState, unitId: string) => menOf(s, unitId).filter((m) => m.status === 'alive').length + extraOf(s, unitId);

/** La section de commandement : l'unité du commandant IA, où aucun joueur n'est directement. Ses équipes sont en dessous. */
export function ownUnit(s: CampState, unitId: string): boolean {
  const members = s.live?.members ?? [];
  const mine = members.find((m) => m.membershipId === s.profile.membershipId)?.unitId;
  return unitId === mine && !members.some((m) => m.unitId === mine && m.membershipId !== s.profile.membershipId && !m.marshal);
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
export function maneuverUnits(s: CampState, now = Date.now(), asked: readonly string[] = []): LiveUnit[] {
  const units = s.live?.units ?? [];
  const manned = units.filter((u) => menOf(s, u.id).some((m) => m.status !== 'out') && !orderProblem(s, u.id, now, { asked }));
  const fighting = manned.filter((u) => !SUPPORT.has(u.symbol));
  // Que du soutien : c'est tout de même tout ce qu'il a.
  const fit = fighting.length ? fighting : manned;
  return fit.filter((u) => !fit.some((v) => v.id !== u.id && isInSubtree(units, u.id, v.id)));
}

/** Fatigue moyenne des hommes encore en jeu, en %, ou null si rien n'est connu. */
export function fatigueOf(s: CampState, unitId: string): number | null {
  const known = menOf(s, unitId).filter((m) => m.status === 'alive').flatMap((m) => s.fatigue?.[m.membershipId] ?? []);
  return known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null;
}
/** « fatigue 72 % (FATIGUÉS) », ou rien. */
export const fatigueText = (s: CampState, unitId: string): string => {
  const pct = fatigueOf(s, unitId);
  return pct === null ? '' : `fatigue estimée ${pct} % (${fatigueLabel(pct)})`;
};

/** Une relève doit être nettement plus fraîche, sinon on déplace deux unités pour rien. */
const FRESHER = 25;

/** Unités à relever, la plus fatiguée d'abord, et par qui : le code choisit, le modèle ordonne. */
export function reliefs(s: CampState, now = Date.now(), asked: readonly string[] = []): Array<{ unit: LiveUnit; text: string }> {
  const own = maneuverUnits(s, now, asked);
  const level = (u: LiveUnit) => fatigueOf(s, u.id) ?? 0;
  const free = own.filter((u) => fatigueOf(s, u.id) !== null && fitOf(s, u.id) > FEW);
  const used = new Set<string>();
  return own
    .filter((u) => level(u) >= TIRED)
    .sort((a, b) => level(b) - level(a))
    .map((unit) => {
      // Une reco ou des tireurs ne tiennent pas une position : en dernier recours.
      const poor = (u: LiveUnit) => Number(u.symbol === 'recon' || u.symbol === 'sniper');
      const by = free.filter((u) => u !== unit && !used.has(u.id) && level(u) < TIRED && level(u) <= level(unit) - FRESHER).sort((a, b) => poor(a) - poor(b) || level(a) - level(b))[0];
      if (by) used.add(by.id);
      const head = `${unit.name} est fatiguée (${level(unit)} %) : ni assaut, ni long trajet`;
      const chiefs = peers(s).map(nameOf).join(' et ');
      return {
        unit,
        text: by
          ? `${head}. Relève : ordre à ${by.name} (${level(by)} %) d'aller prendre sa place ; ordre à ${unit.name} de tenir jusqu'à son arrivée, puis d'aller se reposer à couvert en arrière`
          : `${head}. Aucune unité assez fraîche pour la relever : repos sur place, à couvert${chiefs ? `, ou demandez une relève à ${chiefs} par "say" en "command"` : ''}`,
      };
    });
}

/** Unités fatiguées que l'IA ne commande pas : elle le signale, sans rien ordonner. */
function tiredElsewhere(s: CampState, own: ReadonlySet<string>, now: number, asked: readonly string[]): string[] {
  const chiefs = peers(s).map(nameOf).join(' et ');
  const units = s.live?.units ?? [];
  if (!chiefs) return [];
  return units
    .filter((u) => !own.has(u.id) && !units.some((x) => x.parentId === u.id) && (fatigueOf(s, u.id) ?? 0) >= TIRED && orderProblem(s, u.id, now, { asked }))
    .map((u) => `${u.name} suit ${chiefs} et fatigue (${fatigueOf(s, u.id)} %) : signalez-le-lui par "say" en "command", avec une de vos unités fraîches comme relève s'il y en a`);
}

const FEW = 2;
const MAX_LINES = 10;

/** Emploi de chaque unité qui a une particularité : type, spécialistes, effectif. Rien à dire des autres. */
export function employment(s: CampState, now = Date.now(), asked: readonly string[] = []): string[] {
  const units = s.live?.units ?? [];
  const main = new Set(maneuverUnits(s, now, asked).map((u) => u.id));
  const teamsOf = (u: LiveUnit) => units.filter((v) => v.parentId === u.id && main.has(v.id));
  const pairs = units.filter((u) => teamsOf(u).length > 1).map((u) => `${u.name} : ses équipes ${teamsOf(u).map((v) => v.name).join(' et ')} se commandent chacune par son propre ordre : l'une appuie, l'autre bouge`);
  const each = units
    .filter((u) => !orderProblem(s, u.id, now, { asked }))
    .flatMap((u) => {
      const type = TYPE_USE[u.symbol];
      // Un groupe dont les équipes sont citées ne l'est que pour son type et les hommes qu'il a en propre.
      const whole = main.has(u.id) || type;
      const men = menOf(s, u.id).filter((m) => whole || m.unitId === u.id);
      if (!men.length) return [];
      const fit = men.filter((m) => m.status === 'alive');
      const extra = whole ? extraOf(s, u.id) : 0;
      if (!fit.length && !extra) return !whole ? [] : [`${u.name} : personne en jeu, ne comptez pas dessus`];
      const roles = type ? [] : [...new Set(fit.map((m) => m.individualRole))].flatMap((r) => ROLE_USE[r] ?? []);
      const few = main.has(u.id) && !SUPPORT.has(u.symbol) && fit.length + extra <= FEW ? [`${fit.length + extra} homme${fit.length + extra > 1 ? 's' : ''} en jeu seulement : pas d'assaut seule`] : [];
      const all = [...(type ? [type] : []), ...roles, ...few, ...(extra ? [`${fit.length + extra} hommes en tout, un ordre à un seul téléphone vaut pour tous`] : [])];
      return all.length ? [`${u.name}${type ? ` (${UNIT_TYPE[u.symbol]})` : ''} : ${all.join(' ; ')}`] : [];
    });
  return [...reliefs(s, now, asked).map((r) => r.text), ...tiredElsewhere(s, main, now, asked), ...pairs, ...each].slice(0, MAX_LINES);
}

export const asksStrength = (text: string): boolean => /\b(?:disposez|effectifs?|combien (?:sommes|d hommes|de)|vos (?:hommes|unites|forces|moyens))\b/.test(plain(text));

/** Une ligne de total, comptée par le code : essayé, le modèle se trompe en additionnant lui-même les unités. */
export function strength(s: CampState, now = Date.now()): string {
  const chiefs = new Set([s.profile.membershipId, ...peers(s).map((m) => m.membershipId)]);
  const men = (s.live?.members ?? []).filter((m) => !chiefs.has(m.membershipId) && !m.marshal);
  if (!men.length) return '';
  const main = maneuverUnits(s, now);
  const own = (s.live?.units ?? []).filter((u) => !ownerText(s, u.id));
  const manned = own.filter((u) => SUPPORT.has(u.symbol) && !main.includes(u) && menOf(s, u.id).length);
  // Hommes placés dans un groupe et non dans une de ses équipes : sans eux, le détail ne fait pas le total.
  const heads = own.filter((u) => !SUPPORT.has(u.symbol) && !main.includes(u)).flatMap((u) => {
    const n = men.filter((m) => m.unitId === u.id && m.status === 'alive').length;
    return n ? [`${u.name} (${n})`] : [];
  });
  const list = (us: readonly LiveUnit[]) => us.map((u) => `${u.name} (${fitOf(s, u.id)})`).join(', ');
  const theirs = (s.live?.units ?? []).filter((u) => ownerText(s, u.id) && men.some((m) => m.unitId === u.id));
  const units = s.live?.units ?? [];
  const extra = units.filter((u) => !units.some((x) => x.id === u.parentId) || ownUnit(s, u.parentId!)).reduce((n, u) => n + extraOf(s, u.id), 0);
  return `Total sans vous : ${men.filter((m) => m.status === 'alive').length + extra} hommes en jeu sur ${men.length + extra}${extra ? `, dont ${extra} sans l'application` : ''}. À manœuvrer, avec leurs hommes en jeu : ${list(main) || 'aucune'}.${heads.length ? ` Hors de leurs équipes : ${heads.join(', ')}.` : ''}${manned.length ? ` Soutien : ${list(manned)}.` : ''}${theirs.length ? ` Pas à vous : ${list(theirs)}.` : ''}`;
}
