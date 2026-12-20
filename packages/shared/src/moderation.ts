import { z } from 'zod';

/*
 * Modération des contenus des joueurs (règle Apple 1.2, D108) : filtre des mots injurieux appliqué par le
 * serveur à tout texte publié (chat, ordres, marqueurs, pseudos), signalements vers l'orga, blocage d'un joueur.
 */

/**
 * Mots masqués : insultes et termes haineux courants (français, anglais), comparés sans accents ni majuscules,
 * mot entier, pluriel compris. Liste courte et prudente : l'argot du jeu (« tango », « kill », « neutraliser »)
 * reste permis.
 */
const BANNED = [
  // français
  'connard', 'connasse', 'conasse', 'encule', 'enculer', 'enfoire', 'salope', 'salopard', 'pute', 'putain', 'pd', 'pede',
  'tapette', 'tafiole', 'gouine', 'negre', 'negro', 'bougnoule', 'bicot', 'youpin', 'feuj', 'nique', 'niquer', 'ntm',
  'fdp', 'batard', 'trouduc', 'pouffiasse', 'grognasse', 'mongol', 'triso', 'attarde', 'chintok', 'bamboula',
  // anglais
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bitch', 'cunt', 'asshole', 'dick', 'pussy', 'whore', 'slut',
  'faggot', 'fag', 'nigger', 'nigga', 'retard', 'kike', 'chink', 'spic', 'tranny', 'bastard',
];

const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const BANNED_SET = new Set(BANNED);

/** Le texte avec chaque mot interdit masqué (première lettre gardée : « c****** »). Pur. */
export function cleanText(text: string): string {
  return text.replace(/[\p{L}\p{N}]+/gu, (word) => {
    const w = fold(word);
    const hit = BANNED_SET.has(w) || (w.endsWith('s') && BANNED_SET.has(w.slice(0, -1))) || (w.endsWith('es') && BANNED_SET.has(w.slice(0, -2)));
    return hit ? word[0] + '*'.repeat(word.length - 1) : word;
  });
}

/** Vrai si le texte contient un mot interdit. */
export const hasBannedWord = (text: string) => cleanText(text) !== text;

/* ---------- Signalements ---------- */

export const REPORT_KINDS = ['message', 'object', 'player'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];
export const REPORT_REASONS = ['offensive', 'harassment', 'inappropriate', 'spam', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const createReportSchema = z.object({
  kind: z.enum(REPORT_KINDS),
  /** Message, objet de la carte (marqueur, dessin, photo) ou membre signalé. */
  targetId: z.uuid(),
  reason: z.enum(REPORT_REASONS),
  comment: z.string().trim().max(300).default(''),
});
export type CreateReport = z.input<typeof createReportSchema>;

export const reportSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  kind: z.enum(REPORT_KINDS),
  targetId: z.uuid(),
  reason: z.enum(REPORT_REASONS),
  comment: z.string(),
  /** Extrait du contenu signalé, figé au signalement (le contenu peut être retiré ensuite). */
  excerpt: z.string(),
  reporterName: z.string(),
  /** Auteur du contenu signalé, s'il est un joueur. */
  targetMembershipId: z.uuid().nullable(),
  targetName: z.string().nullable(),
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
  /** Ce que l'orga a fait : contenu retiré, joueur retiré, ou rien (signalement classé). */
  action: z.enum(['removed', 'player_removed', 'dismissed']).nullable(),
});
export type ContentReport = z.infer<typeof reportSchema>;

export const resolveReportSchema = z.object({
  /** removed : retirer le contenu (message masqué, objet supprimé) ; player_removed : retirer son auteur de la partie ; dismissed : classer sans suite. */
  action: z.enum(['removed', 'player_removed', 'dismissed']),
});

/** Texte qui remplace un message retiré par l'orga. */
export const REMOVED_MESSAGE_BODY = '[Message retiré par l\u2019organisation]';

/* ---------- Suppression du compte (règle Apple 5.1.1(v)) ---------- */

export const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });
