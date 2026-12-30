import {
  activationRefusal, brPlayedNow, brZoneAt, captureProgressAt, captureRefusal, conditionsFor, eligibleSteps, FLAG_PERKS, flagWorth, holdRate, insideBrZone, perkParams, perkPhase, perkRadius, perkTiming,
  type BrState, type CommandState, type EscortState, type Flag, type FlagState, type LiveMember, type PerkActivation, type PerkGrant, type PerkId, type RushState,
} from '@bse/shared';
import { distance, type LonLat } from '@web/objects/geometry';
import { plain } from './emergency';
import type { GameEvent } from './events';
import { menOf } from './forces';
import type { CampState } from './protocol';
import { middle, quote, type Refs } from './summary';

/*
 * Les modes de jeu de MapLink (drapeaux, Ruée, escorte, Battle Royale) et les perks, tels que le serveur les montre à une
 * équipe. Le code calcule ce qui est prenable, le score et ce qui peut être lancé ; l'IA choisit. Pur.
 */
export interface ModeState {
  flags: FlagState | null;
  rush: RushState | null;
  escort: EscortState | null;
  br: BrState | null;
  /** null : aucun, ou l'orga ne laisse pas le commandant en lancer. */
  perks: { grants: PerkGrant[]; activations: PerkActivation[] } | null;
  command: CommandState | null;
}
export const NO_MODE: ModeState = { flags: null, rush: null, escort: null, br: null, perks: null, command: null };

export const PERK_NAME: Record<PerkId, string> = { drone: 'drone', jammer: 'brouilleur', satellite: 'satellite', flagLock: 'verrou de drapeau', flagAlarm: 'alarme de drapeau', radioIntercept: 'interception radio' };
const LEVELS: Record<number, string> = { 2: 'commandant', 3: 'capitaine', 4: 'chef d\'équipe', 5: 'joueur' };

const teamOf = (s: CampState) => s.profile.team?.id ?? '';
const span = (ms: number) => (ms < 90_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);
const round = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');
const levels = (list: readonly number[]) => list.map((l) => LEVELS[l] ?? l).join(', ');
const zoneName = (s: CampState, id: string) => s.zones.find((z) => z.id === id)?.name || 'sans nom';
const ownerOf = (s: CampState) => (id: string) => s.flags.find((f) => f.id === id)?.ownerTeamId;

/* ---------- Drapeaux ---------- */

/** Verrou (perk) actif sur un drapeau, posé par une autre équipe. */
const lockOn = (s: CampState, f: Flag, now: number) => s.mode?.perks?.activations.find((a) => a.perkId === 'flagLock' && a.flagId === f.id && a.teamId !== teamOf(s) && perkPhase(a, now) === 'active') ?? null;

/** Pourquoi l'équipe ne peut pas prendre ce drapeau maintenant ; null : il est prenable. */
export function flagIssue(s: CampState, f: Flag, now: number): string | null {
  const lock = lockOn(s, f, now);
  switch (captureRefusal(f, teamOf(s), ownerOf(s), lock !== null)) {
    case 'FLAG_OWN':
      return 'déjà à nous';
    case 'FLAG_LOCKED':
      return lock && !f.orgaLocked ? `verrouillé par l'ennemi encore ${span(Date.parse(lock.endsAt) - now)}` : 'bloqué par l\'orga';
    case 'FLAG_PREREQUISITES': {
      const c = conditionsFor(f.prerequisites, teamOf(s));
      const names = c.flagIds.flatMap((id) => s.flags.filter((x) => x.id === id && x.ownerTeamId !== teamOf(s)).map((x) => quote(x.name)));
      return `il faut d'abord tenir ${names.join(c.mode === 'any' ? ' ou ' : ' et ')}`;
    }
    default:
      return f.hasQr ? null : 'sans QR code, personne ne peut le prendre';
  }
}

const canCapture = (s: CampState, m: LiveMember) => (s.mode?.flags?.rules.captureLevels ?? [2, 3, 4, 5]).includes(m.level) && m.status !== 'out';

/* ---------- Objectifs à prendre ---------- */

/** Ce qu'une unité va prendre : l'étape n'est finie qu'une fois l'objectif pris. */
export interface Target {
  kind: 'flag' | 'sector' | 'escort';
  id: string;
}
/** L'élément visé est-il à prendre maintenant par cette unité ? */
export function targetOf(s: CampState, id: string, unitId: string, now: number): Target | null {
  const f = s.flags.find((x) => x.id === id);
  if (f) return flagIssue(s, f, now) ? null : { kind: 'flag', id };
  const { rush, escort } = s.mode ?? NO_MODE;
  if (rush?.enabled && rush.attackerTeamId === teamOf(s) && rush.active.includes(id)) return { kind: 'sector', id };
  const vip = escort?.enabled && escort.vip && menOf(s, unitId).some((m) => m.membershipId === escort.vip!.membershipId);
  return vip && escort.steps.some((x) => x.zoneId === id && !x.done) ? { kind: 'escort', id } : null;
}
export function reached(s: CampState, t: Target): boolean {
  if (t.kind === 'flag') return ownerOf(s)(t.id) === teamOf(s);
  if (t.kind === 'sector') return s.mode?.rush?.sectors.some((x) => x.zoneId === t.id && x.capturedAt !== null) ?? false;
  return s.mode?.escort?.steps.some((x) => x.zoneId === t.id && x.done === true) ?? false;
}
/** Pourquoi cette unité ne peut pas prendre l'objectif visé, ou null. */
export function targetProblem(s: CampState, id: string, unitId: string, now: number): string | null {
  const f = s.flags.find((x) => x.id === id);
  if (!f || f.ownerTeamId === teamOf(s)) return null;
  const issue = flagIssue(s, f, now);
  if (issue) return `le drapeau ${quote(f.name)} n'est pas prenable maintenant : ${issue}`;
  return menOf(s, unitId).some((m) => canCapture(s, m)) ? null : `cette unité n'a personne dont le grade permet de prendre ${quote(f.name)} (${levels(s.mode?.flags?.rules.captureLevels ?? [])})`;
}
/** Comment prendre l'objectif : ajouté à l'ordre, car les joueurs doivent le lire même si l'IA l'oublie. */
export function howTo(s: CampState, t: Target): string {
  if (t.kind === 'sector') return 'Soyez plus nombreux que l\'ennemi dans la zone jusqu\'à la prise.';
  if (t.kind === 'escort') {
    const hold = s.mode?.escort?.steps.find((x) => x.zoneId === t.id)?.holdMs ?? 0;
    return hold ? `L'escorté doit rester ${span(hold)} dans la zone.` : 'L\'escorté doit entrer dans la zone.';
  }
  const rules = s.mode?.flags?.rules;
  const who = rules && rules.captureLevels.length < 4 ? ` (grades permis : ${levels(rules.captureLevels)})` : '';
  const d = rules?.captureDelay;
  return `Scannez le QR code du drapeau${who}${d?.enabled ? `, puis restez à moins de ${Math.floor(d.diameter / 2)} m pendant ${d.durationSec} s, sans ennemi dans ce cercle` : ''}.`;
}

/** Ce que l'ennemi a pris depuis `since` : le plan en cours n'est plus le bon. */
export function setback(s: CampState, since: number): string | null {
  const after = (at: string | null) => at !== null && Date.parse(at) > since;
  const f = s.flags.find((x) => x.ownerTeamId !== null && x.ownerTeamId !== teamOf(s) && after(x.capturedAt));
  if (f) return `L'ennemi a pris le drapeau ${quote(f.name)} depuis que le plan est fait.`;
  const { rush } = s.mode ?? NO_MODE;
  const lost = rush?.enabled && rush.attackerTeamId !== teamOf(s) && rush.sectors.find((x) => after(x.capturedAt));
  return lost ? `Le secteur ${quote(zoneName(s, lost.zoneId))} est perdu pour de bon : défendez les suivants.` : null;
}

/* ---------- Battle Royale ---------- */

const SOON_MS = 3 * 60_000;
const brNow = (s: CampState, now: number) => {
  const br = s.mode?.br;
  if (!br?.enabled || br.victory) return null;
  const played = brPlayedNow(br, now);
  const zone = brZoneAt(br, played);
  return zone && { br, zone, left: zone.at.nextChangeMs === null ? null : zone.at.nextChangeMs - played };
};
/** Un joueur envoyé là serait-il éliminé, ou le serait-il bientôt ? */
export function brProblem(s: CampState, p: LonLat, now: number): string | null {
  const b = brNow(s, now);
  if (!b) return null;
  if (!insideBrZone(b.zone, p[0], p[1])) return 'lieu hors de la zone du Battle Royale : on y est éliminé';
  const soon = b.left !== null && b.left < SOON_MS;
  if (b.zone.kind === 'circle') {
    const { next, shrinking } = b.zone.at;
    return next && (shrinking || soon) && distance([...next.center], p) > next.radius ? 'lieu bientôt hors de la zone du Battle Royale' : null;
  }
  const { at } = b.zone;
  return soon && !insideBrZone({ kind: 'grid', at: { ...at, locked: [...at.locked, ...at.next] } }, p[0], p[1]) ? 'lieu bientôt hors de la zone du Battle Royale' : null;
}
/** Le bot compte parmi les joueurs : resté « en jeu », il empêcherait son équipe d'être éliminée. */
export function brOut(s: CampState): boolean {
  const br = s.mode?.br;
  if (!br?.enabled || br.seed === null || br.victory) return false;
  const me = s.live?.members.find((m) => m.membershipId === s.profile.membershipId);
  if (!me || me.status === 'out') return false;
  const men = s.live!.members.filter((m) => m !== me && m.teamId === teamOf(s) && !m.marshal);
  return br.rules.solo || (men.length > 0 && men.every((m) => m.status === 'out'));
}

/* ---------- Perks ---------- */

/** Pourquoi ce perk ne peut pas partir maintenant, ou null. Le serveur contrôle à son tour. */
export function perkProblem(s: CampState, id: PerkId, now: number): string | null {
  const g = s.mode?.perks?.grants.find((x) => x.perkId === id);
  if (!g) return 'perk non accordé à votre équipe';
  if (s.live?.gameStatus !== 'running') return 'la partie n\'est pas en cours';
  const last = g.readyAt === null ? null : Date.parse(g.readyAt) - g.cooldownSec * 1000;
  const refusal = activationRefusal(g, s.profile.level, g.used, last, now);
  if (refusal === 'LEVEL') return `réservé à ces grades : ${levels(g.allowedLevels)}`;
  if (refusal === 'QUOTA') return 'nombre d\'utilisations épuisé';
  if (refusal === 'COOLDOWN') return `prêt dans ${span(Date.parse(g.readyAt!) - now)}`;
  const { cost, points } = price(s, id);
  if (cost !== null && points < cost) return `il coûte ${cost} points et vous en avez ${points}`;
  if (FLAG_PERKS.includes(id) && !s.flags.some((f) => f.ownerTeamId === teamOf(s))) return 'aucun drapeau à nous';
  return null;
}
const price = (s: CampState, id: PerkId) => {
  const c = s.mode?.command;
  return { cost: c?.enabled ? (c.costs[id] ?? 0) : null, points: c?.balances.find((b) => b.teamId === teamOf(s))?.points ?? 0 };
};
/** Points à garder pour un verrou, s'il y a un drapeau à protéger. */
const lockReserve = (s: CampState): number => (s.flags.some((f) => f.ownerTeamId === teamOf(s)) && s.mode?.perks?.grants.some((g) => g.perkId === 'flagLock') ? (price(s, 'flagLock').cost ?? 0) : 0);
const PERK_WORD: ReadonlyArray<[PerkId, string]> = [['drone', 'drone'], ['jammer', 'brouill(?:eur|age)'], ['satellite', 'satellite'], ['radioIntercept', 'interception'], ['flagLock', 'verrou'], ['flagAlarm', 'alarme']];
/** « Lancez l'interception radio » : le perk qu'on demande de lancer, ou null. */
export const askedPerk = (body: string): PerkId | null =>
  PERK_WORD.find(([, word]) => new RegExp(`\\b(?:met\\w*|lanc\\w+|envo\\w+|fait|faire|faites|sort\\w*|utilis\\w+|activ\\w+|declench\\w+) (?:decoller |voler |sortir )?(?:le|la|l|un|une|notre|mon) ${word}\\b`).test(plain(body)))?.[0] ?? null;
export const hasPerks = (s: CampState) => !!s.mode?.perks?.grants.length;

const effect = (g: PerkGrant): string => {
  const { arrivalSec, durationSec } = perkTiming(g.perkId, g.params);
  const r = Math.round(perkRadius(g.perkId, g.params));
  const jam = g.perkId === 'jammer' ? perkParams('jammer', g.params) : null;
  const what = {
    drone: `montre les ennemis à moins de ${r} m du lieu choisi`,
    satellite: 'montre les ennemis sur toute la carte, "place" vaut null',
    jammer: `éteint les drones, verrous, alarmes et interceptions ennemis à ${r} m${jam?.disruptChat ? ', coupe leurs messages' : ''}${jam?.jamMap ? ', brouille leur carte' : ''}`,
    flagLock: 'un drapeau à nous ne peut plus être pris, lieu = ce drapeau (F)',
    flagAlarm: `prévient si un ennemi approche à ${r} m d'un drapeau à nous, lieu = ce drapeau (F)`,
    radioIntercept: `recopie les messages rapides ennemis envoyés à moins de ${r} m du lieu choisi`,
  }[g.perkId];
  return `${what}, pendant ${span(durationSec * 1000)}${arrivalSec ? `, arrive après ${arrivalSec} s` : ''}`;
};

const ALONE_M = 50;
const THREAT_M = 120;
const runs = (s: CampState, id: PerkId, flagId: string | null, now: number) => s.mode?.perks?.activations.some((a) => a.perkId === id && a.teamId === teamOf(s) && (flagId === null || a.flagId === flagId) && ['inbound', 'active'].includes(perkPhase(a, now))) ?? false;

/** Le même perk sert déjà à cet endroit : un second serait payé pour rien. */
export const perkRuns = (s: CampState, id: PerkId, at: LonLat, flagId: string | null, now: number): boolean =>
  id === 'satellite' || flagId
    ? runs(s, id, flagId, now)
    : (s.mode?.perks?.activations.some((a) => a.perkId === id && a.teamId === teamOf(s) && ['inbound', 'active'].includes(perkPhase(a, now)) && distance(a.center, at) < a.radius) ?? false);

/**
 * Le perk de drapeau à lancer maintenant : verrou sur un drapeau à nous menacé (alarme, ennemi vu tout près, prise en cours,
 * qu'il annule), sinon alarme sur celui que personne ne garde. L'alarme laisse toujours de quoi payer un verrou.
 * `foes` : ennemis situés.
 */
export function flagGuard(s: CampState, foes: readonly LonLat[], alarmed: ReadonlySet<string>, now: number): { perk: 'flagLock' | 'flagAlarm'; flag: Flag; why: string } | null {
  const worth = (f: Flag) => (s.mode?.flags?.rules.scoring.useFlagValues ? flagWorth(f, s.mode.flags.rules.scoring) : 1);
  const ours = s.flags.filter((f) => f.ownerTeamId === teamOf(s) && !f.orgaLocked && f.hasQr && !runs(s, 'flagLock', f.id, now)).sort((a, b) => worth(b) - worth(a));
  if (!perkProblem(s, 'flagLock', now)) {
    for (const f of ours) {
      const taking = s.mode?.flags?.captures.some((c) => c.flagId === f.id && c.teamId !== teamOf(s));
      const why = taking ? 'l\'ennemi est en train de le prendre' : alarmed.has(f.id) ? 'son alarme a sonné' : foes.some((p) => distance(p, f.position) < THREAT_M) ? 'ennemi tout près' : null;
      if (why) return { perk: 'flagLock', flag: f, why };
    }
  }
  if (perkProblem(s, 'flagAlarm', now)) return null;
  const { cost, points } = price(s, 'flagAlarm');
  if (cost && points - cost < lockReserve(s)) return null;
  const men = (s.live?.members ?? []).filter((m) => m.teamId === teamOf(s) && m.status !== 'out' && m.position && m.membershipId !== s.profile.membershipId);
  const flag = ours.find((f) => !runs(s, 'flagAlarm', f.id, now) && !men.some((m) => distance([m.position!.lon, m.position!.lat], f.position) < ALONE_M));
  return flag ? { perk: 'flagAlarm', flag, why: 'personne ne le garde' } : null;
}

/** Contact ennemi tout frais et situé : un drone dessus, sans attendre une décision. Garde de quoi verrouiller un drapeau. */
export function contactEye(s: CampState, now: number): { at: LonLat; by: string } | null {
  if (perkProblem(s, 'drone', now)) return null;
  const { cost, points } = price(s, 'drone');
  if (cost && points - cost < lockReserve(s)) return null;
  const r = (s.reports ?? []).filter((x) => x.hostile && x.p && x.what !== 'Piège' && now - x.at < 2 * 60_000 && !perkRuns(s, 'drone', x.p, null, now)).at(-1);
  return r ? { at: r.p!, by: r.by } : null;
}

/** Où un perk disponible sert, selon le mode de jeu ou, sans mode, les contacts. Le verrou et l'alarme sont lancés par le code. */
function perkIdeas(s: CampState, refs: Refs, now: number): string[] {
  const free = (id: PerkId) => !perkProblem(s, id, now) && !runs(s, id, null, now);
  const { rush, escort } = s.mode ?? NO_MODE;
  const z = (id: string) => `${refs.of('Z', id)} ${quote(zoneName(s, id))}`;
  const seen = (id: string) => s.zones.some((x) => x.id === id);
  const sector = rush?.enabled ? rush.active.find(seen) : undefined;
  const stage = escort?.enabled ? eligibleSteps(escort.steps, new Set(escort.steps.filter((x) => x.done).map((x) => x.zoneId)), escort.ordered).find(seen) : undefined;
  const foe = (s.reports ?? []).filter((r) => r.hostile && r.p && now - r.at < 15 * 60_000).at(-1);
  const flag = s.mode?.flags ? s.flags.find((f) => !flagIssue(s, f, now)) : undefined;
  const spot = sector ? `${z(sector)}, secteur en jeu` : stage ? `${z(stage)}, prochaine étape` : flag ? `${refs.of('F', flag.id)} ${quote(flag.name)}, avant de le prendre` : foe ? `${refs.of('S', foe.id)}, pour vérifier ce signalement` : null;
  const theirs = s.mode?.perks?.activations.find((a) => a.teamId !== teamOf(s) && a.flagId && perkPhase(a, now) === 'active');
  const lock = theirs && s.flags.find((f) => f.id === theirs.flagId);
  return [
    ...(free('drone') && spot ? [`CONSEIL : drone sur ${spot}.`] : []),
    ...(free('satellite') && !foe && !s.droneContacts.some((c) => now - Date.parse(c.seenAt) < 5 * 60_000) ? ['CONSEIL : satellite, aucun ennemi n\'est situé.'] : []),
    ...(free('jammer') && (lock || sector) ? [`CONSEIL : brouilleur sur ${lock ? `${refs.of('F', lock.id)} ${quote(lock.name)}, contre le perk ennemi` : `${z(sector!)}, au moment de l'assaut`}.`] : []),
    ...(free('radioIntercept') && (foe || sector) ? [`CONSEIL : interception radio sur ${foe ? `${refs.of('S', foe.id)}, là où l'ennemi est signalé` : z(sector!)}.`] : []),
  ];
}

/** Perks de l'équipe, prix et disponibilité ; vide : aucun. */
export function perkLines(s: CampState, now: number, refs: Refs): string[] {
  const p = s.mode?.perks;
  if (!p?.grants.length) return [];
  const c = s.mode?.command;
  const out = c?.enabled ? [`Points de commandement : ${price(s, 'drone').points}. Lancer un perk, c'est l'acheter : son prix est retiré, on peut le reprendre tant qu'il reste des points et des utilisations. Prendre des objectifs en rapporte.`] : [];
  for (const g of p.grants) {
    const { cost } = price(s, g.perkId);
    const problem = perkProblem(s, g.perkId, now);
    out.push([`${g.perkId} (${PERK_NAME[g.perkId]}) : ${effect(g)}`, cost === null ? '' : `prix ${cost}`, g.uses === null ? '' : `reste ${Math.max(0, g.uses - g.used)} sur ${g.uses}`, problem ? `INDISPONIBLE : ${problem}` : 'DISPONIBLE'].filter(Boolean).join(', '));
  }
  for (const a of p.activations) {
    const phase = perkPhase(a, now);
    if (phase === 'over') continue;
    const f = a.flagId && s.flags.find((x) => x.id === a.flagId);
    const when = phase === 'inbound' ? `arrive dans ${span(Date.parse(a.startsAt) - now)}` : phase === 'neutralized' ? 'brouillé par l\'ennemi' : `encore ${span(Date.parse(a.endsAt) - now)}`;
    out.push(`EN COURS, ${a.teamId === teamOf(s) ? 'à nous' : 'à l\'ennemi'} : ${PERK_NAME[a.perkId]}${f ? ` sur ${quote(f.name)}` : ''}, ${when}`);
  }
  return [...out, ...perkIdeas(s, refs, now)];
}

/* ---------- Ce que l'IA lit ---------- */

const victory = (s: CampState, v: { teamId: string | null } | null) => (v ? [`PARTIE JOUÉE : ${v.teamId === teamOf(s) ? 'nous avons gagné' : v.teamId === null ? 'égalité' : 'l\'ennemi a gagné'}.`] : []);
const timeLeft = (limitMin: number | null, playedMs: number) => (limitMin === null ? '' : ` Reste ${span(Math.max(0, limitMin * 60_000 - playedMs))} de jeu.`);

function flagLines(s: CampState, now: number): string[] {
  const st = s.mode?.flags;
  if (!st || !s.flags.length) return [];
  const { rules, score } = st;
  const team = teamOf(s);
  const d = rules.captureDelay;
  const out = [
    'CAPTURE DE DRAPEAUX. Un joueur prend un drapeau en scannant son QR code sur place.' +
      (d.enabled ? ` Il doit ensuite rester ${d.durationSec} s à moins de ${Math.floor(d.diameter / 2)} m : s'il sort, c'est perdu ; un ennemi dans ce cercle met la prise en pause. Pour défendre un drapeau, tenez ce cercle.` : ' La prise est immédiate : un drapeau sans personne se perd en un instant.') +
      (rules.captureLevels.length < 4 ? ` Grades qui peuvent scanner : ${levels(rules.captureLevels)}.` : ''),
  ];
  const r = rules.scoring;
  if (score.enabled) {
    const rate = (id: string) => holdRate(s.flags, id, r);
    const ours = score.scores.find((x) => x.teamId === team)?.points ?? 0;
    const foes = score.scores.filter((x) => x.teamId !== team).sort((a, b) => b.points - a.points);
    const foe = foes[0];
    out.push(`Points : ${round(r.holdPointsPerMin)} par minute et par drapeau tenu${r.captureBonus ? `, ${r.captureBonus} à chaque prise` : ''}${r.useFlagValues ? ', multipliés par la valeur du drapeau' : ''}.${r.target ? ` Victoire à ${r.target} points.` : ''}${r.allFlagsWin ? ' Qui tient tous les drapeaux gagne aussitôt.' : ''}${timeLeft(r.timeLimitMin, score.playedMs)}`);
    out.push(`Score : nous ${Math.floor(ours)} (+${round(rate(team))}/min)${foe ? `, l'ennemi ${Math.floor(foe.points)} (+${round(rate(foe.teamId))}/min)` : ''}.${foe && ours + 1 < foe.points && rate(team) <= rate(foe.teamId) ? ' À ce rythme nous perdons : il faut prendre un drapeau de plus.' : foe && ours > foe.points + 1 && rate(team) >= rate(foe.teamId) ? ' Nous menons : tenir ce que nous avons suffit.' : ''}`);
    out.push(...victory(s, score.victory));
  }
  for (const c of st.captures) {
    const f = s.flags.find((x) => x.id === c.flagId);
    if (f) out.push(`PRISE EN COURS de ${quote(f.name)} par ${c.teamId === team ? 'nous' : 'L\'ENNEMI'} : ${Math.round((100 * captureProgressAt(c, now)) / c.durationMs)} %${c.paused ? ', en pause' : ''}.`);
  }
  return out;
}

/** État d'un drapeau, ajouté à sa ligne du résumé. */
export function flagText(s: CampState, f: Flag, now: number): string {
  const worth = s.mode?.flags?.rules.scoring.useFlagValues ? `, vaut ${flagWorth(f, s.mode.flags.rules.scoring)}` : '';
  if (!s.mode?.flags) return worth;
  const issue = flagIssue(s, f, now);
  const opens = s.flags.filter((x) => x.ownerTeamId !== teamOf(s) && conditionsFor(x.prerequisites, teamOf(s)).flagIds.includes(f.id)).map((x) => quote(x.name));
  return `${worth}${f.ownerTeamId === teamOf(s) ? ', à DÉFENDRE' : issue ? `, pas prenable : ${issue}` : ', PRENABLE maintenant'}${opens.length ? `, ouvre la prise de ${opens.join(' et ')}` : ''}`;
}

/** Règles et état du mode de jeu. `refs` et `places` : de quoi désigner les zones et le centre du Battle Royale. */
export function modeLines(s: CampState, refs: Refs, places: Map<string, LonLat>, now: number): string[] {
  const out = flagLines(s, now);
  const { rush, escort } = s.mode ?? NO_MODE;
  const team = teamOf(s);
  const zone = (id: string) => (s.zones.some((z) => z.id === id) ? `${refs.of('Z', id)} ${quote(zoneName(s, id))}` : 'un secteur que vous ne voyez pas');
  if (rush?.enabled) {
    const attack = rush.attackerTeamId === team;
    const next = rush.line === null ? [] : rush.sectors.filter((x) => x.line === rush.line! + 1);
    out.push(
      `RUÉE. Des secteurs se prennent l'un après l'autre, par la présence : la barre monte quand les attaquants sont plus nombreux que les défenseurs dans la zone, plus vite avec plus d'écart. Un secteur pris l'est pour de bon.${timeLeft(rush.timeLimitMin, rush.playedMs)} ${attack ? 'NOUS ATTAQUONS : il faut tout prendre avant la fin du temps. Regroupez le plus d\'hommes possible dans le secteur actif.' : 'NOUS DÉFENDONS : tenez jusqu\'à la fin du temps, avec au moins autant d\'hommes qu\'eux dans le secteur actif. S\'il tombe, repliez-vous sur le suivant.'}`,
      ...rush.sectors.filter((x) => rush.active.includes(x.zoneId)).map((x) => `Secteur à ${attack ? 'PRENDRE' : 'TENIR'} maintenant : ${zone(x.zoneId)}, barre à ${Math.round(x.progress * 100)} %${x.contested ? ', disputé' : ''}.`),
      ...(next.length ? [`Ensuite : ${next.map((x) => zone(x.zoneId)).join(', ')}.`] : []),
      ...victory(s, rush.victory),
    );
  }
  if (escort?.enabled) {
    const ours = escort.attackerTeamId === team;
    const done = new Set(escort.steps.filter((x) => x.done).map((x) => x.zoneId));
    const open = eligibleSteps(escort.steps, done, escort.ordered);
    const steps = escort.steps.map((x, i) => `${zone(x.zoneId)}${i === escort.steps.length - 1 ? ' (arrivée)' : ''} : ${x.done === null ? 'état inconnu' : x.done ? 'faite' : open.includes(x.zoneId) ? 'À FAIRE' : 'plus tard'}${x.holdMs ? `, y rester ${span(x.holdMs)}` : ''}`);
    const vip = escort.vip && s.live?.members.find((m) => m.membershipId === escort.vip!.membershipId);
    const unit = vip && s.live?.units.find((u) => u.id === vip.unitId);
    const pause = escort.paused && { outside: 'l\'escorté est hors zone', hit: 'l\'escorté est touché', signal: 'position de l\'escorté perdue', game: 'partie en pause' }[escort.paused];
    out.push(
      ours
        ? `ESCORTE. Nous devons amener ${escort.vip ? quote(escort.vip.name) : 'l\'escorté'}${unit ? ` (dans ${refs.of('U', unit.id)} ${unit.name})` : ''}${vip ? `, ${vip.status === 'alive' ? 'en jeu' : 'TOUCHÉ'}` : ''}, vivant, à l'arrivée. Une unité ouvre la route, une reste autour de lui, il ne passe jamais devant.${timeLeft(escort.timeLimitMin, escort.playedMs)}${pause ? ` Avancement arrêté : ${pause}.` : ''}`
        : `ESCORTE. L'ennemi doit amener un des siens à l'arrivée ; empêchez-le jusqu'à la fin du temps. Vous ne savez pas qui c'est : tenez les zones d'étape et l'arrivée, et les chemins qui y mènent.${timeLeft(escort.timeLimitMin, escort.playedMs)}`,
      `Étapes${escort.ordered ? ' dans l\'ordre' : ''} : ${steps.join(' ; ')}.`,
      ...victory(s, escort.victory),
    );
  }
  const b = brNow(s, now);
  if (b) {
    const { br, zone: z, left } = b;
    out.push(`BATTLE ROYALE. La dernière équipe en jeu gagne. La zone se réduit : hors d'elle plus de ${br.rules.graceSec} s, un joueur est éliminé. Un éliminé ne revient pas : évitez les pertes, soyez dans la prochaine zone avant tout le monde, à couvert, et laissez les autres se battre.${br.rules.solo ? ' Chacun pour soi : ne donnez pas d\'ordre.' : ''}${br.aliveSides === null ? '' : ` Encore en jeu : ${br.aliveSides} équipes, ${br.alivePlayers} joueurs.`}`);
    if (z.kind === 'circle') {
      const { current, next, shrinking } = z.at;
      const ref = refs.of('Z', 'br');
      places.set(ref, [...(next ?? current).center]);
      const inside = s.zones.length && s.zones.find((x) => x.type !== 'playArea' && x.type !== 'grid' && distance(middle(x.geometry), places.get(ref)!) < 100);
      out.push(`Cercle actuel : ${Math.round(current.radius)} m de rayon. ${next ? `Prochain : ${Math.round(next.radius)} m autour de ${ref} (son centre${inside ? `, près de ${quote(inside.name)}` : ''}), ${shrinking ? `la zone se referme, encore ${span(left ?? 0)}` : `la zone se referme dans ${span(left ?? 0)}`}.` : `Il ne bouge plus, centre ${ref}.`}`);
    } else out.push(`Carrés fermés : ${z.at.locked.join(', ') || 'aucun'}.${z.at.next.length ? ` Prochains, dans ${span(left ?? 0)} : ${z.at.next.join(', ')}.` : ''}`);
  } else if (s.mode?.br?.enabled) out.push('BATTLE ROYALE.', ...victory(s, s.mode.br.victory));
  return out;
}

/* ---------- Événements ---------- */

export function rushEvents(s: CampState, next: RushState): GameEvent[] {
  const before = s.mode?.rush;
  if (!next.enabled || !before?.enabled) return [];
  const attack = next.attackerTeamId === teamOf(s);
  return next.sectors.flatMap((x) => {
    const old = before.sectors.find((o) => o.zoneId === x.zoneId);
    const name = quote(zoneName(s, x.zoneId));
    if (x.capturedAt && !old?.capturedAt) return [{ key: `sector:${x.zoneId}`, text: attack ? `Le secteur ${name} est pris : on passe au suivant` : `Le secteur ${name} est perdu pour de bon : repliez-vous sur le suivant`, goal: attack ? 'won' as const : 'lost' as const }];
    return !attack && x.progress >= 0.5 && (old?.progress ?? 0) < 0.5 ? [{ key: `bar:${x.zoneId}`, text: `L'ennemi a pris la moitié du secteur ${name} : il faut plus d'hommes dans la zone` }] : [];
  });
}
export function escortEvents(s: CampState, next: EscortState): GameEvent[] {
  const before = s.mode?.escort;
  if (!next.enabled || !before?.enabled) return [];
  return next.steps.filter((x) => x.done && !before.steps.find((o) => o.zoneId === x.zoneId)?.done).map((x) => ({ key: `step:${x.zoneId}`, text: `Étape d'escorte ${quote(zoneName(s, x.zoneId))} faite par ${next.attackerTeamId === teamOf(s) ? 'nous' : 'l\'ennemi'}`, goal: next.attackerTeamId === teamOf(s) ? 'won' as const : undefined }));
}
export const wonEvent = (s: CampState, before: { teamId: string | null } | null | undefined, v: { teamId: string | null } | null): GameEvent[] => (v && !before ? [{ key: 'victory', text: victory(s, v)[0]! }] : []);
