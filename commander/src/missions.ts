import type { LiveUnit, Order } from '@bse/shared';
import { bearing, distance, type LonLat } from '@web/objects/geometry';
import { plain } from './emergency';
import { menOf } from './forces';
import type { CampState } from './protocol';

/*
 * Une unité envoyée voir quelque chose doit un compte rendu. Le code tient l'attente (partie, arrivée, relances, fin) ; le
 * modèle ne fait que parler. En mémoire seulement : un redémarrage oublie l'attente, pas l'ordre. Pur.
 */
export interface Mission {
  /** Identifiant de l'ordre. */
  id: string;
  unitId: string;
  unitName: string;
  /** « une lumière signalée par Loup », ou le texte de l'ordre. */
  what: string;
  /** Où l'unité doit aller, et ce qu'elle doit regarder. */
  goal: LonLat;
  target: LonLat | null;
  sentAt: number;
  arrivedAt: number | null;
  /** Dernière fois qu'on s'est parlé. */
  heardAt: number;
  nudges: number;
}

const NEAR_GOAL_M = 60;
const NEAR_TARGET_M = 120;
export const MISSION_MS = 20 * 60_000;
export const MAX_NUDGES = 3;
/** Le temps de regarder, une fois sur place ; et sans arrivée, le temps de demander où elle en est. */
const LOOK_MS = 2 * 60_000;
const ROAD_MS = 6 * 60_000;

/** L'ordre envoie-t-il regarder quelque chose ? Tenir ou appuyer en « renseignant » n'est pas une reconnaissance. */
export const isRecon = (text: string) => /\b(?:observer|observez|reconnaitre|reconnaissez|en reconnaissance|une reconnaissance|verifier|verifiez|identifier|identifiez|allez voir|aller voir)\b/.test(plain(text));

/** Le bot ne lit pas le canal d'une unité : l'ordre dit toujours où répondre. */
export function asksReport(text: string): string {
  if (/« ?équipe ?»|canal équipe/i.test(text)) return text;
  const t = text.trim();
  return `${t}${/[.!?]$/.test(t) ? '' : '.'} ${/compte|rapport/i.test(t) ? 'Répondez' : 'Votre compte rendu'} dans « Équipe ».`;
}

/** Remplacée : un ordre plus récent, de lui ou de l'autre commandant, à cette unité ou à toute l'équipe. */
export const replaced = (m: Mission, orders: readonly Order[]) =>
  orders.some((o) => o.id !== m.id && o.kind === 'order' && (o.unitId === m.unitId || o.unitId === null) && Date.parse(o.createdAt) > m.sentAt);

export function isThere(m: Mission, s: CampState): boolean {
  return menOf(s, m.unitId).some((x) => {
    if (!x.position || x.status === 'out') return false;
    const p: LonLat = [x.position.lon, x.position.lat];
    return distance(p, m.goal) <= NEAR_GOAL_M || (m.target !== null && distance(p, m.target) <= NEAR_TARGET_M);
  });
}

export type Nudge = 'arrived' | 'waiting' | 'late' | 'lost';
/** Faut-il lui parler maintenant ? `haste` accélère les tests. */
export function nudge(m: Mission, there: boolean, now: number, haste = 1): Nudge | null {
  if (m.nudges > MAX_NUDGES) return null;
  const quiet = (now - m.heardAt) * haste;
  // Déjà sur place au moment de l'ordre : on lui laisse le temps de le lire.
  if (there && m.arrivedAt === null) return (now - m.sentAt) * haste >= 30_000 ? 'arrived' : null;
  if (quiet < (m.arrivedAt !== null ? LOOK_MS : ROAD_MS)) return null;
  return m.nudges >= MAX_NUDGES ? 'lost' : m.arrivedAt !== null ? 'waiting' : 'late';
}

export type Answer = 'ack' | 'wait' | 'arrived' | 'question' | 'report';
/** Ce que l'unité envoyée répond. Un accusé ou un « attendez » ne clôt rien. */
export function readAnswer(body: string): Answer {
  const t = plain(body);
  if (/\?\s*$/.test(body)) return 'question';
  if (/\b(?:attendez|attends|patientez|une minute|deux minutes|une seconde|pas encore|encore rien|toujours rien|on (?:cherche|regarde|observe|verifie))\b/.test(t)) return 'wait';
  // Un accusé suivi d'un vrai contenu (« reçu, c'est un campeur ») est un compte rendu.
  const rest = t.replace(/\b(?:bien recu|recu|ok|okay|copie|copy|roger|affirmatif|compris|d accord|ca marche|c est parti|en route|on (?:y va|part|bouge|arrive|est partis?|est en route)|j y vais|je pars|merci|chef|mon|commandant|ici|a vous|termine)\b/g, ' ').trim();
  if (/^(?:nous sommes |on est |sommes |suis )?(?:bien )?(?:en place|en position|sur place|arrives?|sur zone)$/.test(rest.replace(/ +/g, ' '))) return 'arrived';
  return rest.replace(/ +/g, ' ').length < 4 && !/\bras\b/.test(rest) ? 'ack' : 'report';
}

const minutes = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min`;

export const waitingText = (m: Mission, now: number) =>
  `Vous attendez le compte rendu de ${m.unitName}, envoyé voir ${m.what} il y a ${minutes(now - m.sentAt)}${m.arrivedAt === null ? ', pas encore sur place' : ', sur place'}. Vous ne savez pas encore ce que c'est.`;

export function nudgeText(m: Mission, why: Exclude<Nudge, 'lost'>, now: number): string {
  const facts = {
    arrived: `${m.unitName} arrive près de ${m.what}. Demandez ce qu'ils voient ou entendent.`,
    waiting: `${m.unitName} est sur place depuis ${minutes(now - (m.arrivedAt ?? now))} près de ${m.what}, sans rien vous dire. Relancez simplement, autrement que la dernière fois.`,
    late: `${m.unitName} n'est toujours pas près de ${m.what}, ${minutes(now - m.sentAt)} après votre ordre. Demandez où ils en sont et si quelque chose les gêne.`,
  };
  return `${facts[why]} Un seul "say" en "team", une ou deux phrases adressées à ${m.unitName}, avec une question précise. Ni ordre, ni reproche, ni conclusion : vous ne savez pas encore.`;
}
/** Le modèle s'est tu : la question part quand même. */
export const nudgeFallback = (m: Mission, why: Exclude<Nudge, 'lost'>) =>
  why === 'late' ? `${m.unitName}, où en êtes-vous ? Quelque chose vous gêne ?` : `${m.unitName}, vous y êtes. Qu'est-ce que vous voyez ?`;

export function answerText(m: Mission, answer: Answer, by: string, channel: string, markerRef: string | null, from: LonLat | null = null): string {
  const to = channel === 'dm' ? `en "dm" à ${by}` : `en "${channel === 'command' ? 'command' : 'team'}"`;
  const at = m.target ?? m.goal;
  // Essayé : à « c'est où ? », le modèle donnait le poste d'observation au lieu de ce qu'il faut regarder.
  const where = from && answer === 'question' ? ` L'endroit à regarder est à ${Math.round(distance(from, at) / 10) * 10} m de ${by}, azimut ${Math.round(bearing(from, at)) % 360} (certain, calculé) : s'il demande où c'est, donnez ces deux chiffres et aucun autre lieu.` : '';
  if (answer !== 'report') return `${by}, de ${m.unitName}, que vous avez envoyé voir ${m.what}, vous parle${answer === 'arrived' ? ' : ils sont sur place. Demandez ce qu\'ils voient ou entendent' : ' : répondez à sa question'}.${where} Un seul "say" ${to}, une ou deux phrases.`;
  return [
    `C'est le compte rendu que vous attendiez : ${by}, de ${m.unitName}, envoyé voir ${m.what}.`,
    `D'abord un "say" ${to} : réagissez à ce qu'il vient de dire, avec ses mots, et dites ce que cela change. S'il manque l'essentiel (combien, où, vers où), posez une seule question.`,
    `Puis, seulement si c'est utile, un "order" à ${m.unitName} et à personne d'autre : rester en observation, ou revenir.${markerRef ? ` Si le doute est levé, "removeMarker" ${markerRef}.` : ''}`,
  ].join('\n');
}

export const missionOf = (list: readonly Mission[], s: CampState, membershipId: string | null) =>
  list.find((m) => menOf(s, m.unitId).some((x) => x.membershipId === membershipId)) ?? null;

export const busy = (list: readonly Mission[], u: LiveUnit) => list.some((m) => m.unitId === u.id);
