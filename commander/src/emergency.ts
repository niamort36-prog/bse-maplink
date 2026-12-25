/*
 * Urgence réelle : décidée par le code, jamais par l'IA. En cas de doute, le message est traité comme réel : une
 * fausse alerte coûte un message, l'inverse peut coûter bien plus.
 */

export const EMERGENCY_REPLY = 'Urgence réelle : prévenez l\'orga et appelez le 15 ou le 112.';

/** Débuts de mots ou d'expressions, réglables dans la web app. « blessé » seul en fait partie : le jeu dit « touché » ou « médic ». */
export const DEFAULT_EMERGENCY_WORDS = [
  'blessé', 'blessure', 'vraie urgence', 'urgence réelle', 'urgence médicale', 'pour de vrai', 'inconscient', 'perdu connaissance', 'évanoui', 'malaise', 'ne respire', 'respire plus',
  'respire mal', 'crise cardiaque', 'arrêt cardiaque', 'hémorragie', 'saigne', 'fracture', 'cassé la jambe', 'cassé le bras', 'entorse', 'commotion', 'est sonné', 'complètement sonné', 'plus de façon cohérente', 'incohérent', 'désorienté', 'propos confus', 'hypothermie', 'insolation', 'allergi',
  'un accident', 'samu', 'pompier', 'ambulance', 'les secours', 'appelez le 15', 'appelle le 15', 'appelez le 112', 'appelle le 112', 'arrêt de jeu', 'arrêt du jeu', 'arrêtez le jeu',
  'arrêter le jeu', 'arrête le jeu', 'stop jeu', 'stoppez le jeu', 'stop game', 'no play', 'cease fire', 'cessez le feu',
];

/** Minuscules, sans accents ni ponctuation, bordé d'espaces : « Arrêt-de jeu ! » → « arret de jeu ». */
export const plain = (s: string): string =>
  ` ${s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/œ/g, 'oe').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

export function isEmergency(text: string, words: readonly string[]): boolean {
  const t = plain(text);
  return words.some((w) => {
    const p = plain(w).trimEnd();
    return p.length > 1 && t.includes(p);
  });
}
