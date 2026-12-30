import { z } from 'zod';
import { isEmergency, plain } from './emergency';

/* Réglages d'un commandant : comportement et scénario. Un par camp, jamais partagés. */

export const STYLES = ['defensive', 'offensive', 'resistant', 'guerrilla'] as const;
export type Style = (typeof STYLES)[number];

/** Chaque style change le texte donné à l'IA et des valeurs calculées par le code (part des unités, distance au contact, temps entre deux initiatives). */
export const DOCTRINE: Record<Style, { label: string; conduct: string; engagedShare: number; standoffM: number; initiativeMs: number }> = {
  defensive: { label: 'Défensif', conduct: 'Tenez les points clés, gardez toujours une réserve, cherchez les hauteurs et les couverts. Contre-attaques courtes, puis retour en position.', engagedShare: 0.5, standoffM: 150, initiativeMs: 90_000 },
  offensive: { label: 'Offensif', conduct: 'Gardez l\'initiative et concentrez vos forces sur un point : une unité fixe l\'ennemi de face, une autre le déborde par le flanc.', engagedShare: 1, standoffM: 50, initiativeMs: 45_000 },
  resistant: { label: 'Résistant', conduct: 'Petit effectif qui connaît le terrain : cachez-vous, renseignez, tenez les villages et les bois. Évitez le choc frontal.', engagedShare: 0.34, standoffM: 200, initiativeMs: 120_000 },
  guerrilla: { label: 'Guérilla', conduct: 'Embuscades et harcèlement, puis repli immédiat vers un point de regroupement. Dispersez-vous, ne tenez jamais le terrain.', engagedShare: 0.67, standoffM: 100, initiativeMs: 60_000 },
};

const cursor = z.number().int().min(0).max(10);
export const personaSchema = z.object({
  style: z.enum(STYLES),
  /** 0 autoritaire … 10 à l'écoute. */
  listening: cursor,
  /** 0 prudent … 10 audacieux. */
  boldness: cursor,
  /** 0 froid … 10 chaleureux. */
  warmth: cursor,
  /** Tics de langage, humour, vocabulaire. */
  voice: z.string().trim().max(1000),
  /** Personne réelle dont il s'inspire, et la fiche relue par l'orga, qui fait foi. */
  roleName: z.string().trim().max(80),
  role: z.string().trim().max(3000),
});
export type Persona = z.infer<typeof personaSchema>;

/** Une ligne d'« Il ignore » : elle ne part vers l'IA qu'une fois révélée, à la main ou à son heure. */
export const hiddenLineSchema = z.object({ id: z.uuid(), text: z.string().trim().min(1).max(500), revealAt: z.iso.datetime().nullable(), revealed: z.boolean() });
export type HiddenLine = z.infer<typeof hiddenLineSchema>;

const SAFETY = ['sécurité', 'zone interdite', 'interdit', 'lunette', 'protection', 'joule', 'fps', 'secours'];

const snowflake = z.string().trim().regex(/^(\d{17,20})?$/, 'Un identifiant Discord est un nombre de 17 à 20 chiffres (mode développeur, clic droit, « Copier l\'identifiant »).');
export const discordSchema = z.object({
  /** Vide : pas de salon. */
  channelId: snowflake,
  /** Répondre quand on le mentionne, ou lire tout le salon. */
  listen: z.enum(['mention', 'all']),
  /** Rôle dont les messages sont des directives ; vide : aucun. */
  roleId: snowflake,
  /** Partie et équipe pour lesquelles l'orga a choisi ce salon, écrit par le code : ailleurs, il donnerait les plans à l'adversaire. */
  bound: z.string().max(100).default(''),
});

export const MODES = ['mute', 'validation', 'autonomous'] as const;
export const settingsSchema = z.object({
  mode: z.enum(MODES),
  /** L'IA remplit une fiche pour chaque message, en plus des listes de mots. */
  contactSheet: z.boolean(),
  /** Minutes entre deux tours d'initiative d'un chef offensif en Autonome ; 0 : jamais. */
  initiativeMinutes: z.number().int().min(0).max(30),
  /** Il conçoit un plan par étapes, le suit et le dessine ; il remplace alors les tours d'initiative. */
  missionPlan: z.boolean(),
  /** Il peut lancer les perks de l'équipe, donc dépenser ses points. */
  usePerks: z.boolean(),
  /** Zone de MapLink où il combat ; null : tout le terrain. */
  combatZoneId: z.uuid().nullable(),
  /** Minutes entre deux points de situation ; 0 : jamais. */
  sitrepMinutes: z.number().int().min(0).max(60),
  /** Minutes avant de retirer un contact qu'il a posé et que rien ne confirme. */
  contactMinutes: z.number().int().min(1).max(120),
  discord: discordSchema,
  persona: personaSchema,
  knows: z.string().trim().max(6000),
  ignores: z.array(hiddenLineSchema).max(50),
  believes: z
    .string()
    .trim()
    .max(2000)
    .refine((s) => !isEmergency(s, SAFETY), 'Une fausse information ne peut pas porter sur la sécurité (zones interdites, protections, puissance des répliques, secours).'),
});
export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  mode: 'validation',
  contactSheet: true,
  initiativeMinutes: 0,
  missionPlan: false,
  usePerks: true,
  combatZoneId: null,
  sitrepMinutes: 5,
  contactMinutes: 10,
  discord: { channelId: '', listen: 'mention', roleId: '', bound: '' },
  persona: { style: 'defensive', listening: 5, boldness: 5, warmth: 5, voice: '', roleName: '', role: '' },
  knows: '',
  ignores: [],
  believes: '',
};

export const isRevealed = (l: HiddenLine, now: number) => l.revealed || (l.revealAt !== null && Date.parse(l.revealAt) <= now);

/** Tout ce que l'IA a le droit de savoir du scénario : le reste d'« Il ignore » n'en sort jamais, pas même son existence. */
export const knownScenario = (s: Settings, now: number): string =>
  [s.knows, ...s.ignores.filter((l) => isRevealed(l, now)).map((l) => l.text), s.believes].filter(Boolean).join('\n');

const engagedOf = (style: Style, unitCount: number) => Math.max(1, Math.round(unitCount * DOCTRINE[style].engagedShare));

/**
 * Manœuvre du style, rappelée à côté de la demande. Essayé avec gemma4:26b : dite seulement en tête du texte, les quatre
 * styles donnaient les mêmes ordres.
 */
export function maneuver(style: Style, unitCount: number): string {
  const n = engagedOf(style, unitCount);
  const rest = unitCount - n;
  const some = `${n} unité${n > 1 ? 's' : ''}`;
  const others = rest > 0 ? `${rest === 1 ? 'l\'autre' : `les ${rest} autres`}` : '';
  return {
    defensive: `${some} sur une position de « défense » ou d'« appui » ; ${others ? `${others} en réserve, sur place, prête à contre-attaquer` : 'gardez de quoi vous replier'}. N'avancez pas sur l'ennemi : laissez-le venir.`,
    offensive: `toutes les unités attaquent le même point : une en « appui » pour fixer l'ennemi, ${unitCount > 1 ? 'les autres le débordent par le flanc, par l\'« itinéraire couvert » s\'il y en a un' : 'puis assaut'}. Pas de simple observation, personne en attente.`,
    resistant: `${some} cachée${n > 1 ? 's' : ''} en « observation » pour renseigner ; ${others ? `${others} à couvert à un « regroupement », loin de l'ennemi` : 'repli dès qu\'on vous voit'}. Aucun assaut, on ne tire que pour se dégager.`,
    guerrilla: `${some} en « embuscade » : tir court, puis repli immédiat ; ${others ? `${others} au « regroupement » où tous se retrouvent` : 'donnez aussi le « regroupement » où se replier'}. Ne tenez aucune position.`,
  }[style];
}

const level = (v: number, low: string, high: string) => (v <= 3 ? low : v >= 7 ? high : null);

/** Portrait donné à l'IA. Le caractère change le ton, jamais les contrôles. */
export function personaText(p: Persona, unitCount: number): string {
  const d = DOCTRINE[p.style];
  const engaged = engagedOf(p.style, unitCount);
  const traits = [
    level(p.listening, 'autoritaire : vous tranchez vite et ne discutez pas', 'à l\'écoute : vous tenez compte des avis et expliquez'),
    level(p.boldness, 'prudent : vous vérifiez avant d\'engager', 'audacieux : vous prenez des risques calculés'),
    level(p.warmth, 'froid : factuel, sans familiarité', 'chaleureux : vous encouragez vos hommes'),
  ].filter(Boolean);
  return [
    `Style de jeu : ${d.label}. ${d.conduct}`,
    unitCount ? `Règle de votre style : ${engaged} unité${engaged > 1 ? 's' : ''} engagée${engaged > 1 ? 's' : ''} au plus sur ${unitCount}, sans compter le soutien (medic, radio, drone, commandement), et ${d.standoffM} m au moins entre vos positions et un contact ennemi connu, sauf assaut voulu.` : '',
    `Caractère : ${traits.length ? traits.join(' ; ') : 'équilibré'}.`,
    p.voice && `Façon de parler : ${p.voice}`,
    p.role &&
      `Façon de commander inspirée de ${p.roleName || 'une personne réelle'} :\n${p.role}\nVous n'êtes pas cette personne : n'inventez aucune citation, ne lui prêtez aucun propos, ne reprenez aucune idéologie de haine et rien de sa vie privée.`,
  ]
    .filter(Boolean)
    .join('\n');
}

const POST = '(?:le |mon )?(?:qg|commandement|commandant|pc|toc)';
/** « QG, ici Alpha », « Commandement de Bravo-1 », « Alpha pour QG », « on fait quoi, QG ? » : on lui parle. « On est au QG » : on parle du lieu. */
const TO_POST = new RegExp(`^\\W*(?:all[oô][ ,]+)?${POST}\\b\\s*(?:[,:!?.…-]|ici\\b|de\\b|pour\\b|d'|$)|^[^,.!?]{0,30}\\b(?:pour|à|appelle) ${POST}\\s*[,:!?.]|,\\s*${POST}\\s*[?!.]*\\s*$`, 'i');
/** Tapé vite, sans virgule : « commandant j'ai rien à faire », « commandant envoyez Bravo ». */
const NO_COMMA = /^ (?:qg|commandement|commandant|toc) (?:j|je|on|nous|vous|tu|peux|ou|que|quoi|quel\w*|qui|comment|combien|est ce|\w+ez) /;
/** Le joueur appelle-t-il ce commandant ? Indicatif reconnu en mot entier, sans accents ni casse, ou nom de son poste. */
export const calls = (text: string, callsign: string) => (plain(callsign).trim() !== '' && plain(text).includes(plain(callsign))) || TO_POST.test(text) || NO_COMMA.test(plain(text));
