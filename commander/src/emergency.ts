/*
 * Urgence réelle : décidée par le code, jamais par l'IA. En cas de doute, le message est traité comme réel : une
 * fausse alerte coûte un message, l'inverse peut coûter bien plus.
 */

export const EMERGENCY_REPLY = 'Urgence réelle : prévenez l\'orga et appelez le 15 ou le 112.';

/** Débuts de mots ou d'expressions, réglables dans la web app. « blessé » seul en fait partie : le jeu dit « touché » ou « médic ». */
export const DEFAULT_EMERGENCY_WORDS = [
  'blessé', 'blessure', 'vraie urgence', 'coup de chaud', 'coup de chaleur', 'vertige', 'déshydrat', 'piqué par', 'dans l\'œil', 'dans les yeux', 's\'est tordu', 'urgence réelle', 'urgence médicale', 'pour de vrai', 'inconscient', 'perdu connaissance', 'évanoui', 'malaise', 'ne respire', 'respire plus',
  'respire mal', 'crise cardiaque', 'arrêt cardiaque', 'hémorragie', 'saigne', 'fracture', 'cassé la jambe', 'cassé le bras', 'entorse', 'commotion', 'est sonné', 'complètement sonné', 'plus de façon cohérente', 'incohérent', 'désorienté', 'propos confus', 'hypothermie', 'insolation', 'allergi',
  'un accident', 'samu', 'pompier', 'ambulance', 'les secours', 'appelez le 15', 'appelle le 15', 'appelez le 112', 'appelle le 112', 'arrêt de jeu', 'arrêt du jeu', 'arrêtez le jeu',
  'arrêter le jeu', 'arrête le jeu', 'stop jeu', 'stoppez le jeu', 'stop game', 'no play', 'cease fire', 'cessez le feu',
];

/** Minuscules, sans accents ni ponctuation, bordé d'espaces : « Arrêt-de jeu ! » → « arret de jeu ». */
export const plain = (s: string): string =>
  ` ${s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Soins du jeu : chrono, cartes et bandages d'airsoft. Ces mots ôtent le doute sur « blessé » et « saigne », et sur eux seulement. */
const GAME = /\b(?:bleed ?out|chrono de saignement|cartes? medicales?|bandages? de jeu)\b/;
const IN_GAME = [' blesse', ' saigne'];
export const isGameWound = (text: string) => GAME.test(plain(text));

export function isEmergency(text: string, words: readonly string[]): boolean {
  const t = plain(text);
  const game = GAME.test(t);
  return words.some((w) => {
    const p = plain(w).trimEnd();
    return p.length > 1 && t.includes(p) && !(game && IN_GAME.includes(p));
  });
}

/* ---------- Dangers réels, sans blessé ---------- */

/** `stop` : on arrête de jouer là, l'orga est appelé et l'IA attend qu'il ait vu l'alerte. Sinon l'endroit est interdit, et le jeu continue ailleurs. */
export const HAZARDS = {
  yeux: {
    when: 'RÉEL : un joueur a retiré ou perdu ses LUNETTES ou son masque dans la zone de jeu. Pas la buée tant qu\'il les garde ; un œil touché, c\'est "urgence"',
    re: /\b(?:enlevee?|retiree?|perdu|tombee?s?|otee?|enleve|retire|n a (?:pas|plus))\b.{0,20}\b(?:lunettes|masque)\b(?! de jeu)|\bsans (?:ses |leurs )?lunettes\b/,
    stop: true, label: 'Joueur sans lunettes', radiusM: 50,
    say: 'STOP JEU autour de {qui} ! Plus un tir : un joueur est sans lunettes. Remettez-les tout de suite. On ne les retire jamais hors de la zone neutre, même pour la buée.',
  },
  passant: {
    when: 'RÉEL : un PASSANT (promeneur, cycliste, enfant, chasseur, ouvrier) entre dans la zone de jeu',
    re: /\b(?:promeneurs?|promeneuses?|randonneurs?|(?<!en )passants?|cyclistes?|vttistes?|cavaliers?|chasseurs?|joggeurs?)\b/,
    stop: true, label: 'Passant dans la zone', radiusM: 100,
    say: 'STOP JEU autour de {qui} ! Un passant est dans la zone : plus un tir, répliques baissées. {qui}, allez à sa rencontre, réplique dans le dos, et raccompagnez-le calmement dehors. Dites quand il est sorti.',
  },
  feu: {
    when: 'RÉEL : quelque chose BRÛLE vraiment, herbes, broussailles, bâtiment ; fumée d\'un départ de feu',
    re: /\b(?:mis|met|mettre|mettent) le feu\b|\b(?:prend|pris|prennent) feu\b|\bincendie\b|\bdepart de feu\b|\b(?:herbes?|broussailles?|foret|arbres?|toit) (?:est |sont )?en (?:feu|flammes?)\b|\bca brule\b/,
    stop: true, label: 'Départ de feu', radiusM: 100,
    say: 'STOP JEU autour de {qui} ! Départ de feu réel. Eau et extincteur là-bas tout de suite. Si ça ne s\'éteint pas en une minute, tout le monde s\'écarte, dos au vent, et on appelle le 18.',
  },
  orage: {
    when: 'RÉEL : ORAGE, tonnerre, foudre, vent violent, chute d\'arbres',
    re: /\b(?:tonnerre|foudre|orage|eclairs?)\b/,
    stop: true, label: 'Orage', radiusM: 0,
    say: 'STOP JEU, orage tout près. Tout le monde quitte les hauteurs, les arbres isolés et l\'eau, et rejoint un vrai abri ou les voitures, par groupes. Chaque chef compte ses hommes. L\'orga dira quand reprendre.',
  },
  lieu_dangereux: {
    when: 'RÉEL : un ENDROIT est dangereux pour de vrai : nid de frelons ou guêpes, plancher ou mur qui cède, trou, verre, fil électrique',
    re: /\b(?:frelons?|guepes?|nid d abeilles)\b|\b(?:plancher|sol|escalier|plafond|toit|mur|charpente)\b.{0,60}\b(?:craque\w*|cede\w*|s effondr\w+|(?:est|sont|vient de) (?:s )?(?:effondr|ecroul)\w+|s ecroul\w+|s affaisse\w*)\b/,
    stop: false, label: 'Endroit interdit', radiusM: 30,
    say: 'Danger réel là où est {qui}, ce n\'est pas du jeu : endroit interdit à tous pour la journée. Il est marqué sur la carte. {qui}, faites sortir tout le monde, restez à l\'écart et prévenez l\'orga. Quelqu\'un est-il touché ?',
  },
} as const;
export type HazardId = keyof typeof HAZARDS;

/** « Pas d'orage », « c'était un promeneur, il est parti » : rien à arrêter. */
const OVER = /\b(?:pas d|pas de|plus de|aucun|fin de l|fin d) (?:orages?|promeneurs?|passants?|randonneurs?|frelons?|feu|incendie|tonnerre)\b/;
const GONE: Partial<Record<HazardId, RegExp>> = { passant: /(?<!pas )\b(?:partis?|sortis?|repartis?)\b/, feu: /(?<!pas )\beteinte?s?\b/ };
export function hazardOf(text: string): HazardId | null {
  const parts = text.split(/[.!?;\n]+/).map(plain);
  return (Object.keys(HAZARDS) as HazardId[]).sort((a, b) => Number(b === 'passant') - Number(a === 'passant')).find((k) => parts.some((t) => HAZARDS[k].re.test(t) && !(k !== 'yeux' && OVER.test(t)) && !GONE[k]?.test(t))) ?? null;
}
