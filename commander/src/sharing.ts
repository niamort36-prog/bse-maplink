import { isInSubtree, LEVEL, type LiveMember } from '@bse/shared';
import { plain } from './emergency';
import { calls } from './profile';
import type { CampState } from './protocol';

/*
 * Commander à deux dans la même équipe (D150). L'ORBAT dit qui commande quoi : une unité est au commandant placé dans elle, ou
 * dans l'unité la plus proche au-dessus. L'IA n'ordonne qu'aux siennes et ne revient pas sur un ordre de l'autre. Pur.
 */

/** Un ordre de l'autre commandant tient pendant ce temps, ou jusqu'à ce qu'il rende l'unité. */
export const HOLD_MS = 20 * 60_000;

const nameOf = (m: Pick<LiveMember, 'callsign' | 'nickname'>) => m.callsign || m.nickname;
const quote = (s: string) => `« ${s.replace(/[«»]/g, '"').replace(/\s+/g, ' ').trim().slice(0, 200)} »`;

const isCommander = (m: LiveMember, s: CampState) => m.level === LEVEL.commander && !m.marshal && m.teamId === s.profile.team?.id;
/** Les autres commandants de l'équipe. */
export const peers = (s: CampState): LiveMember[] => (s.live?.members ?? []).filter((m) => m.membershipId !== s.profile.membershipId && isCommander(m, s));

/** Un message qui commande une unité est un ordre : sans cela, il partirait sans l'accord de l'orga. */
export const commands = (text: string, units: readonly string[], toAll = true): boolean =>
  text.split(/[.!?;\n]+/).map(plain).some((s) => /(?<!\b(?:vous|si) )\b(?!(?:assez|chez|nez|rez)\b)\w{2,}ez\b/.test(s) && [...units.map(plain), ...(toAll ? [' toute l equipe ', ' a tous '] : [])].some((u) => u.trim() && s.includes(u)));

/** Texte sans les unités dont le nom contient un des noms cherchés : « Alpha 1, tenez » ne parle pas d'Alpha tout entier. */
export function without(s: CampState, text: string, names: readonly string[]): string {
  const longer = (s.live?.units ?? []).map((u) => plain(u.name)).filter((n) => names.some((x) => n !== plain(x) && n.includes(plain(x))) && !names.some((x) => plain(x) === n));
  return text.split(/(?<=[.!?;\n])/).map((part) => longer.sort((a, b) => b.length - a.length).reduce((t, n) => t.replaceAll(n, ' autre '), plain(part)) + (/[.!?;\n]$/.exec(part)?.[0] ?? '')).join('');
}

type Owner = { kind: 'mine' | 'shared' | 'none' } | { kind: 'peer'; peer: LiveMember };

/** Commandant de l'unité selon l'ORBAT, ou null : personne au-dessus d'elle, ou deux commandants dans la même unité sans chef désigné. */
function headOf(s: CampState, unitId: string): LiveMember | null {
  const units = s.live?.units ?? [];
  const all = (s.live?.members ?? []).filter((m) => isCommander(m, s) || m.membershipId === s.profile.membershipId);
  const seen = new Set<string>();
  for (let u = units.find((x) => x.id === unitId); u && !seen.has(u.id); u = units.find((x) => x.id === u!.parentId)) {
    seen.add(u.id);
    const { id, leaderMembershipId } = u;
    const heads = all.filter((m) => m.unitId === id);
    const head = all.find((m) => m.membershipId === leaderMembershipId) ?? (heads.length === 1 ? heads[0]! : null);
    if (head) return head;
    if (heads.length) return null;
  }
  return null;
}

export function ownerOf(s: CampState, unitId: string): Owner {
  const others = peers(s);
  if (!others.length) return { kind: 'mine' };
  const me = s.profile.membershipId;
  const head = headOf(s, unitId);
  if (head) return head.membershipId === me ? { kind: 'mine' } : { kind: 'peer', peer: head };
  // Sans commandant au-dessus d'elle : à tous, sauf si l'IA a déjà ses propres hommes. Seule dans une unité « PC », elle n'a pas de branche.
  const branch = (s.live?.members ?? []).some((m) => m.membershipId !== me && !isCommander(m, s) && m.unitId !== null && headOf(s, m.unitId)?.membershipId === me);
  return { kind: branch ? 'none' : 'shared' };
}

interface Standing {
  at: number;
  by: string;
  body: string;
  holds: boolean;
}
const LEAVE_IT = /\b(?:ne|n|pas|laiss\w*|touch\w*)\b/;

/**
 * Dernier mot de l'autre commandant (ou de l'orga) sur une unité. MapLink ne montre à un commandant que les ordres qu'il a
 * donnés ou reçus (D123) : ceux de l'autre se lisent donc surtout dans le chat.
 */
function standing(s: CampState, unitId: string, now: number, asked: readonly string[]): Standing | null {
  const units = s.live?.units ?? [];
  const unit = units.find((u) => u.id === unitId);
  if (!unit) return null;
  const others = new Map(peers(s).map((m) => [m.membershipId, nameOf(m)]));
  const me = s.profile.callsign ?? s.profile.nickname;
  const names = units.filter((u) => isInSubtree(units, u.id, unitId)).map((u) => u.name);
  const mentions = (text: string) => names.some((n) => plain(without(s, text, names)).includes(plain(n)));
  const men = new Set((s.live?.members ?? []).filter((m) => m.unitId !== null && isInSubtree(units, unitId, m.unitId)).map((m) => m.membershipId));
  const shared = ownerOf(s, unitId).kind === 'shared';
  const list: Standing[] = [
    ...s.orders
      .filter((o) => o.kind === 'order' && (o.senderMembershipId === null ? o.unitId !== null : others.has(o.senderMembershipId)) && o.recipients.some((r) => men.has(r.membershipId)))
      .map((o) => ({ at: Date.parse(o.createdAt), by: o.senderName, body: o.body, holds: true })),
    ...s.messages.flatMap((m) => {
      const by = m.senderMembershipId && others.get(m.senderMembershipId);
      if (!by) return [];
      // « Faucon, prenez Bravo » lui rend l'unité ; « Faucon, laissez Bravo » la garde.
      const toMe = m.channel === 'dm' || calls(m.body, me);
      if (toMe) return mentions(m.body) ? [{ at: Date.parse(m.createdAt), by, body: m.body, holds: LEAVE_IT.test(plain(m.body)) }] : [];
      return commands(without(s, m.body, names), names, shared) ? [{ at: Date.parse(m.createdAt), by, body: m.body, holds: true }] : [];
    }),
    ...asked.filter((t) => mentions(t) && !LEAVE_IT.test(plain(t))).map((body) => ({ at: now, by: 'orga', body, holds: false })),
  ];
  const last = list.filter((x) => now - x.at < HOLD_MS).sort((a, b) => a.at - b.at).at(-1);
  return last?.holds ? last : null;
}

/**
 * Pourquoi l'IA ne peut pas donner d'ordre à cette unité (null : toute l'équipe), ou null. `asked` : consignes de l'orga, qui peuvent
 * lui rendre une unité. `since` : ne regarde que ce que l'autre a dit depuis (ordre déjà accepté par l'orga).
 */
export function orderProblem(s: CampState, unitId: string | null, now: number, { asked = [], since = 0 }: { asked?: readonly string[]; since?: number } = {}): string | null {
  const units = s.live?.units ?? [];
  const covered = units.filter((u) => unitId === null || isInSubtree(units, unitId, u.id));
  const whole = unitId === null ? ' : donnez un ordre à chacune de vos unités, pas à toute l\'équipe' : '';
  for (const u of covered) {
    const owner = ownerOf(s, u.id);
    if (owner.kind === 'peer') return `${u.name} est sous les ordres de ${nameOf(owner.peer)}${whole || ' : demandez-le-lui par "say" en "command"'}`;
    if (owner.kind === 'none') return `${u.name} n'est pas dans votre partie de l'ORBAT${whole}`;
  }
  for (const u of covered) {
    const last = standing(s, u.id, now, asked);
    if (last && last.at > since) return `${last.by} a déjà donné un ordre à ${u.name} : ${quote(last.body)}, vous n'y revenez pas`;
  }
  return null;
}

/** Unité que deux commandants se partagent : l'orga, seul à voir tous les ordres, valide ceux de l'IA même en Autonome. */
export const isShared = (s: CampState, unitId: string | null): boolean =>
  (s.live?.units ?? []).some((u) => (unitId === null || isInSubtree(s.live!.units, unitId, u.id)) && ownerOf(s, u.id).kind === 'shared');

/** « sous les ordres de Vega », ou rien. */
export function ownerText(s: CampState, unitId: string): string {
  const o = ownerOf(s, unitId);
  return o.kind === 'peer' ? `sous les ordres de ${nameOf(o.peer)}` : o.kind === 'none' ? 'hors de votre commandement' : '';
}

/** « Qui commande Bravo ? » : la réponse exacte, que le modèle déduit mal. */
export function whoCommands(s: CampState, asked: readonly string[]): string[] {
  const others = peers(s);
  const about = asked.filter((t) => /\b(?:qui (?:commande|dirige)|a qui (?:est|sont|obei)|sous (?:les|vos|tes) ordres)/.test(plain(t)));
  if (!others.length || !about.length) return [];
  return (s.live?.units ?? [])
    .filter((u) => about.some((t) => plain(without(s, t, [u.name])).includes(plain(u.name))))
    .map((u) => {
      const { kind } = ownerOf(s, u.id);
      return `${u.name} est ${kind === 'mine' ? 'sous vos ordres, à vous seul' : kind === 'shared' ? `commun à vous et à ${others.map(nameOf).join(' et ')}` : ownerText(s, u.id)}`;
    });
}

/** Ce que l'IA doit savoir du partage, placé à côté de la demande. Vide : elle commande seule. */
export function sharing(s: CampState, now: number, asked: readonly string[]): string[] {
  const others = peers(s);
  if (!others.length) return [];
  const units = s.live?.units ?? [];
  const who = others.map(nameOf).join(' et ');
  const of = (kind: Owner['kind']) => units.filter((u) => ownerOf(s, u.id).kind === kind).map((u) => u.name).join(', ');
  const [mine, shared, peer] = [of('mine'), of('shared'), of('peer')];
  const held = units.flatMap((u) => {
    const last = ownerOf(s, u.id).kind === 'peer' ? null : standing(s, u.id, now, asked);
    return last ? [`${u.name} suit déjà un ordre de ${last.by} : ${quote(last.body)}. Ne lui en donnez pas d'autre : placez vos unités pour l'aider`] : [];
  });
  return [
    `${who} est aussi commandant de cette équipe. Chacun a ses unités. Ne contredisez ni n'annulez jamais ses ordres`,
    ...(mine ? [`À vous seul : ${mine}. Vos ordres vont à ces unités seulement, une par une, jamais à "all"`] : []),
    ...(shared ? [`À vous deux : ${shared}. Prenez celles dont il ne se sert pas. MapLink ne vous montre pas tous ses ordres : dans le doute, demandez-lui par "say" en "command"`] : []),
    ...(peer ? [`À ${who} seulement, pas à vous : ${peer}. Aucun ordre à elles. Pour leur aide, demandez à ${who} par "say" en "command". Placez vos unités là où les siennes ne sont pas, pour les couvrir`] : []),
    ...held,
  ];
}
