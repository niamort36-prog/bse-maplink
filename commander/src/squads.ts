import { plain } from './emergency';

/*
 * Rapport de squad : souvent, un seul joueur tient l'application pour huit sur le terrain. Le commandant demande donc à
 * chaque squad combien ils sont vraiment. Lu par le code ; le texte du joueur est gardé tel quel. Pur.
 */

export interface Squad {
  /** Dernière demande envoyée. */
  askedAt: number;
  /** Demandes déjà envoyées : une, puis un seul rappel. */
  asks: number;
  /** Effectif annoncé, avec ceux qui n'ont pas l'application. */
  count?: number;
  /** Le rapport, mot pour mot. */
  text?: string;
  by?: string;
}
export type Squads = Readonly<Record<string, Squad>>;

export const SQUAD_REMIND_MS = 5 * 60_000;
/** Passé ce délai, « 8 » tout seul n'est plus une réponse à la demande. */
export const SQUAD_ANSWER_MS = 30 * 60_000;

const WORDS = ['deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
const N = `(\\d{1,2}|${WORDS.join('|')}|vingt)`;
const value = (s: string) => (/^\d/.test(s) ? Number(s) : s === 'vingt' ? 20 : WORDS.indexOf(s) + 2);
/** « On est 8 », « effectif 8 », « on n'est plus que 5 ». Ni « on est 3 minutes en retard », ni « on est 2 blessés ». */
const US = new RegExp(`\\b(?:on (?:est|sera|n est)|nous sommes|ne sommes|effectif(?: (?:total|complet))?|(?:squad|groupe|equipe) (?:de|a)|reste(?: plus)? que) (?:plus que |que |maintenant |en tout |au total |environ |de |encore )*${N}\\b(?! (?:m|metres?|km|min|minutes?|h|heures?|s|secondes?|blesses?|touches?|morts?|sur|contre|contacts?|ennemis?)\\b)`);
/** Réponse à la demande : « 8 dont 1 medic », « oui, 8 joueurs ». */
const BARE = new RegExp(`^ (?:(?:oui|salut|recu|ok|alors|ici|toc|commandant) )*${N}\\b(?! (?:medics?|mitrailleu\\w*|tireurs?|eclaireurs?|snipers?|radios?|lampes?|chargeurs?|m|metres?|km|min|minutes?|h|heures?)\\b)|\\b${N} (?:personnes?|hommes?|joueurs?|gars|pax|operateurs?|mecs|membres?|en tout|au total|sur place)\\b`);
/** Il parle de l'ennemi, ou d'un point sur le terrain. */
const FOE = /\b(?:ennemis?|adversaires?|hostiles?|contacts?|vois|voit|voyons|apercu\w*|entends|azimut|opfor|en face)\b/;

/** Effectif donné par un joueur pour sa squad, ou null. `asked` : on vient de le lui demander. */
export function readCount(text: string, asked: boolean): number | null {
  const t = plain(text);
  if (FOE.test(t) || (!asked && text.includes('?'))) return null;
  if (/\b(?:je suis|suis) (?:tout |toute )?seule?\b/.test(t)) return 1;
  const found = US.exec(t) ?? (asked ? BARE.exec(t) : null);
  const raw = found?.slice(1).find(Boolean);
  if (!raw) return null;
  // « On est 7 plus moi » : huit.
  const n = value(raw) + (/\b(?:plus|et) moi\b/.test(t) || /\+\s*moi\b/i.test(text) ? 1 : 0);
  return n >= 1 && n <= 60 ? n : null;
}

export const askSquad = (who: string, unit: string, again: boolean) =>
  again
    ? `${who}, je n'ai pas encore le rapport de ${unit}. Combien êtes-vous en tout, avec ceux qui n'ont pas l'application ?`
    : `${who}, rapport de ${unit}, ici en privé : combien êtes-vous en tout, avec ceux qui n'ont pas l'application ? Qui a un rôle à part (medic, mitrailleur, tireur, éclaireur) ? Munitions, radio ? Exemple : « 8 en tout, 1 medic, 1 mitrailleur, munitions pleines ».`;
