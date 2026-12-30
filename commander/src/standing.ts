import type { Message, Order } from '@bse/shared';
import { plain } from './emergency';

/** Ordre ou consigne reçu en jeu, gardé jusqu'à ce qu'il soit trop vieux ou remplacé. */
export interface Standing {
  id: string;
  at: number;
  by: string;
  /** Qui le donne : l'orga et l'autre commandant décident ; un joueur propose. */
  rank: 'orga' | 'chief' | 'player';
  text: string;
  /** Lieu joint à l'ordre. */
  position: [number, number] | null;
}
const KEEP_MS = 2 * 3_600_000;
const MAX_KEPT = 6;

export const keepStanding = (list: readonly Standing[], add: Standing | null, now: number): Standing[] =>
  [...list.filter((x) => x.id !== add?.id && now - x.at < KEEP_MS), ...(add ? [add] : [])].slice(-MAX_KEPT);

/** « -ez » qui ne sont pas des ordres. */
const NOT_ORDERS = /\b(?:vous )?(?:avez|allez|savez|voyez|entendez|recevez|copiez|chez|assez|rendez-vous|nez|pouvez|voulez|etiez|aviez)\b|\bvous (?:dites|faites)\b/g;
const TU = 'envoie|attaque|defends|tiens|prends|garde|surveille|laisse|arrete|place|mets|lance|capture|va|deplace|reste|protege|utilise|verrouille|replie|avance|occupe|evite|concentre|regroupe|fais|dis|demande';
const COMMANDS = new RegExp(`\\b(?:\\w{3,}ez|dites|faites)\\b|\\b(?:il faut|je veux|je vous ordonne|ordre|consigne|priorite|votre mission|mission :|objectif :)|^\\W*[\\w-]+\\W+(?:${TU})\\b(?! ennemi)`);
/** « Vautour, envoyez Bravo au moulin » : un ordre, et non une question ni un renseignement. */
export const isCommand = (text: string): boolean => !/\?\s*$/.test(text) && COMMANDS.test(plain(text).replace(NOT_ORDERS, ' '));

/** L'ordre touche à la manœuvre : le plan de mission doit être refait. « Parlez moins » n'y change rien. */
export const changesPlan = (text: string): boolean =>
  /\b(?:attaqu|assaut|pren(?:ez|ds|dre)|captur|defen|tenez|tiens|tenir|gard(?:ez|e)|proteg|repli|avanc|envo[iy]|reconna|surveill|patrouill|abandon|laiss|arret|cess|priorit|objectif|mission|concentr|evit|occup|regroup|deplac)/.test(plain(text));

/** L'ordre fait bouger quelqu'un : une unité doit recevoir le sien. « Gardez Bravo en réserve » n'en demande pas. */
export const movesUnits = (text: string): boolean => /\b(?:attaqu|assaut|prene[zr]|prends|captur|repli|avanc|envo[iy]|deplac|reconna|occup|regroup)/.test(plain(text));

/** Un ordre de MapLink, lu comme un message du canal « commandement ». */
export const asMessage = (o: Order): Message => ({
  id: o.id, gameId: o.gameId, channel: o.channel === 'team' ? 'team' : 'command', teamId: o.teamId, unitId: null, recipientMembershipId: null,
  senderMembershipId: o.senderMembershipId, senderName: o.senderName, body: o.body, position: o.position, createdAt: o.createdAt, readBy: [],
});
