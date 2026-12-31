import { randomUUID } from 'node:crypto';
import { FLAG_PERKS, type MapObject, type Message } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '@web/objects/geometry';
import { discordProblem, mayGo, planAction, planProblem, removal, replySchema, SCANS, type Action } from './actions';
import { ApiError } from './api';
import { BrainError, type Brain } from './brain';
import { addFact, digestDue, digestProblem, digestSchema, digestTurns, DIGEST_MS, EMPTY, recall, situationFact, type Chronicle } from './chronicle';
import { Commander } from './commander';
import { hazardOf, HAZARDS, type HazardId, EMERGENCY_REPLY, isEmergency } from './emergency';
import { distinct, readersOf, shownTo } from './audience';
import { changes, chatEvent, sitrep, toClean, unackedEvents, type GameEvent, type Sitrep, type UnitPlaces } from './events';
import { ASKS_PLAN, demand, GIVES_MISSION, planSchema, planText, planTurns, progress, withoutRefs, type MissionPlan, type PlanReply, type Step, type Task } from './plan';
import { calls, DEFAULT_SETTINGS, DOCTRINE, knownScenario, personaText, type Settings } from './profile';
import type { DiscordMessage, DiscordPort } from './discord';
import { buildTurns, reminders } from './prompt';
import { asksDrawing, asksMark, asksPast } from './tactics';
import { handleCard, namedObjects } from './doctrine';
import { settled, triageSchema, triageTurns, type Heard } from './triage';
import { around, clears, shape, type Env, directed, forbidden, grantsFire, handle, holdsFire, kindsOf, namedUnit, OPEN_MS, urgency, type Case, type Draw, type Handling, type Must, type Open } from './cases';
import { plain } from './emergency';
import { TIRED } from './fatigue';
import { employment, fatigueOf, maneuverUnits, menOf, reliefs } from './forces';
import { answerText, asksReport, busy, isRecon, isThere, MAX_NUDGES, MISSION_MS, missionOf, nudge, nudgeFallback, nudgeText, readAnswer, replaced, waitingText, type Answer, type Mission, type Nudge } from './missions';
import { asMessage, changesPlan, isCommand, keepStanding, movesUnits } from './standing';
import { askedPerk, brProblem, contactEye, flagGuard, flagIssue, hasPerks, howTo, PERK_NAME, perkProblem, reached, setback, targetOf, targetProblem } from './mode';
import { geometry } from './radio';
import { checked, sheetSchema, sheetTurns, symbolFor, type Known } from './sheet';
import { instructions, countOf, readReport, reportName, scout, symbolOf, type Report } from './reports';
import { isShared, orderProblem, ownerText, peers } from './sharing';
import { askSquad, readCount, SQUAD_ANSWER_MS, SQUAD_REMIND_MS, type Squad } from './squads';
import { asksGear, bulletins, gearOf, gearReply, readGear, skyAdvice, sunProblem } from './sky';
import { middle, nameOf, quote, type Refs } from './summary';
import type { Alert, CampState, CampView, Entry, Plan, Proposal, Side } from './protocol';
import { emergencyWords, type Store } from './store';
import type { Ground } from './terrain/ground';
import type { Weather } from './weather';

/** Messages rapprochés regroupés, et souffle entre deux réponses. */
export interface Pace {
  groupMs: number;
  restMs: number;
  retryMs: number;
  /** Tour de garde : ordres sans accusé, ménage, point de situation. */
  watchMs: number;
  /** Divise le temps entre deux initiatives et entre deux points (essais). */
  haste: number;
  /** Le temps qu'une squad se remplisse et nomme son chef, avant de lui demander son rapport. */
  squadMs?: number;
}
export const PACE: Pace = { groupMs: 2_000, restMs: 5_000, retryMs: 1_500, watchMs: 10_000, haste: 1 };
/** Une étape du plan à trois unités en prend onze : il doit en rester pour répondre. */
const MAX_SENDS_PER_MINUTE = 30;
const SPARE_SENDS = 10;
const MAX_JOURNAL = 200;
const MAX_REPORTS = 10;
/** Faits montrés dans la web app. */
const SHOWN_FACTS = 60;
const MAX_MISSIONS = 5;
/** Après un compte rendu, la conversation reste ouverte : le commandant a pu poser une question. */
const TALK_MS = 5 * 60_000;
/** En dessous, deux signalements parlent de la même chose. */
const SAME_REPORT_M = 60;
/** Une position proche du lieu demandé convient aussi. */
const SAME_AREA_M = 300;
const RALLY_M = 600;
const MAX_SORTED = 6;
const MAX_TRIAGED = 50;
/** Il demande à engager, ou se dit en place et prêt. */
const ENGAGE = /\b(?:on (?:les )?(?:engage|tire|attaque|allume)|on peut (?:engager|tirer|attaquer)|feu vert|autorisation (?:de )?(?:tir|tirer|feu|engager)|(?:sommes|on est|suis) (?:en (?:position|place) )?(?:et )?prets?|en position et prets?|prets? (?:a )?(?:faire feu|tirer|engager)|en position et (?:en )?attente?)\b/;
/** Un allié à cette distance de la cible retient le feu vert. */
const DANGER_M = 100;
/** Menace traitée : ses marques à cette distance du point signalé sont retirées. */
const CLEAR_M = 200;
const ROUTE = 'Itinéraire conseillé';
/** Un itinéraire vers l'ennemi s'arrête à cette distance. */
const STANDOFF_M = 60;
const AWAY_M = 150;
const MAX_KNOWN = 6;
/** Le plan attend que l'échange en cours soit fini, et ne change pas sans arrêt. */
const PLAN_QUIET_MS = 30_000;
const PLAN_GAP_MS = 3 * 60_000;
const REPLAN_MS = 60_000;
/** Au-delà, un ordre jamais lu n'a plus de sens. */
const ORDER_AGE_MS = 30 * 60_000;
const GUARD_GAP_MS = 30_000;
const EYE_GAP_MS = 5 * 60_000;
/** Un ennemi vu près d'un drapeau le menace pendant ce temps. */
const THREAT_MS = 3 * 60_000;
const STEP = 'Étape ';
const seconds = (since: number) => `${Math.max(1, Math.round((Date.now() - since) / 1000))} s`;
const INITIATIVE = 'TOUR D\'INITIATIVE : personne ne vous demande rien. Reprenez la situation et décidez vous-même la suite, en chef offensif : patrouille ou nouveau point à contrôler, approche, appui, contournement ou repli. Donnez UN ordre à une équipe sur le terrain, avec son lieu, et UN message court qui dit ce que vous décidez et pourquoi. Ne répétez pas un ordre déjà donné ; si rien ne change, une seule action "none". Aucun tir sur des gens non identifiés.';
const AMBUSH = 'Embuscade';
const RALLY = 'Point de repli';
const OBSERVE = 'Poste d\'observation';
const PATROL = 'Patrouille';
const GOAL = 'Objectif';
/** « Direction la lisière au nord » : il envoie quelqu'un, il faut un "order" pour que le lieu soit sur la carte. */
const SENDS = /\b(?:direction (?:le|la|l|les)|dirige[zr]? vous|dirige toi|deplacez vous|rejoignez|rejoins|allez (?:au|a|vers|sur|reconnaitre|fouiller)|vous (?:allez )?(?:fouille[zr]|reconnaissez|reconnaitre)|avancez (?:vers|jusqu))\b/;
/** « J'ai marqué la zone sur la carte » : vrai seulement si un repère est parti. */
const CLAIMS_MARK = /\b(?:j ai|je (?:vous |te |t )?)\s*(?:marqu|trac|pos|plac|indiqu|dessin|mets|mis)\w*\b.{0,60}\b(?:carte|marqueurs?)\b/;
const PATROL_ROUTE = 'Circuit de patrouille';
/** Rayons essayés pour un point de passage, du plus large au plus court. */
const PATROL_M = [150, 110, 70];
const PATROL_FRESH_MS = 10 * 60_000;
/** Une demande, et non le récit de ce qu'on fait (« j'observe la route »). */
const ASKS = /\b(?:marqu\w*|donn\w*|indiqu\w*|propos\w*|montr\w*|trouv\w*|plac(?:e|es|er|ez)|organis\w*|prepar\w*|trac\w*|besoin|demand\w*|peux|peut|pouvez|fais|faites|lance\w*)\b|\bou (?:je |on |nous |me |se |dois|doit|devons|puis)/;
const BEARINGS: Array<[RegExp, number]> = [[/\bnord est\b/, 45], [/\bsud est\b/, 135], [/\bsud ouest\b/, 225], [/\bnord ouest\b/, 315], [/\b(?:au|vers le) nord\b/, 0], [/\b(?:a l|vers l) ?est\b/, 90], [/\b(?:au|vers le) sud\b/, 180], [/\b(?:a l|vers l) ?ouest\b/, 270]];
const ATTACK = /\b(?:assaut|attaquez|contre attaquez|debordez|enveloppez|emparez vous|percez|donnez l assaut|prenez (?:le|la|l|les) (?!position|garde|contact|liaison|releve|temps|commandement|relais))\b/;
/** Il refuse l'ordre : aucun mouvement n'est attendu. */
const DENIES = /\b(?:negatif|refus\w*|impossible|interdite?s?|verrouille\w*|ne (?:peux|peut|pouvons) pas)\b/;
const MAX_NOTES = 12;
/** Derniers messages du salon Discord gardés en mémoire, jamais sur le disque. */
const MAX_ROOM = 10;
const MAX_PROPOSALS = 20;
/** Au-delà, la situation a changé : une proposition ne part plus, un message n'appelle plus de réponse. */
const STALE_MS = 10 * 60_000;
const OLD_QUESTION_MS = 3 * 60_000;
const EMERGENCY_REPEAT_MS = 60_000;
/** Un même événement est tu pendant ce temps ; un ordre sans accusé n'est relancé qu'une fois par fenêtre. */
const EVENT_REPEAT_MS = 3 * 60_000;
const ACK_REPEAT_MS = 10 * 60_000;
/** La même annonce de météo n'est pas refaite avant ce temps. */
const BULLETIN_REPEAT_MS = 3 * 3_600_000;
/** Après sa question sur le matériel de nuit, un simple « négatif » y répond. */
const GEAR_ANSWER_MS = 10 * 60_000;

/** Ce qui fait agir un commandant : écoute, décide, contrôle, propose, envoie. Un par camp, rien de commun entre eux que `brain`. */
export class Officer {
  readonly commander: Commander;
  private journal: Entry[] = [];
  private proposals: Proposal[] = [];
  private alerts: Alert[] = [];
  private seen = new Set<string>();
  private messages: Message[] = [];
  private directives: string[] = [];
  private discordAsked: Array<{ author: string; text: string; leader: boolean }> = [];
  private room: string[] = [];
  private sends: number[] = [];
  private warned = new Map<string, number>();
  private events: Array<GameEvent & { at: number }> = [];
  private known = new Map<string, number>();
  private timer: { due: number; id: NodeJS.Timeout } | null = null;
  private readonly watch: NodeJS.Timeout;
  /** Heure à partir de laquelle il peut agir sans qu'on l'appelle. */
  private initiativeAt = 0;
  /** Dernier point de situation, et heure du suivant. */
  private last: Sitrep | null = null;
  private sitrepAt = 0;
  /** Point à faire au prochain tour, quel qu'en soit le motif : en plein combat, il attendrait sinon sans fin un moment libre. */
  private reportDue = false;
  /** Retraits déjà tentés : un refus du serveur n'est pas répété à chaque tour de garde. */
  private cleaned = new Map<string, number>();
  private thinking: AbortController | null = null;
  private restUntil = 0;
  /** Unités dont la fatigue est déjà signalée, jusqu'à ce qu'elles aient récupéré. */
  private tired = new Set<string>();
  private effortSavedAt = 0;
  /** Annonces de météo faites, et dernière question sur le matériel de nuit. */
  private announced = new Map<string, number>();
  private gearAskedAt = 0;
  /** Depuis quand chaque squad a un joueur : on lui laisse le temps de se former. */
  private readonly formed = new Map<string, number>();
  /** Unités envoyées voir quelque chose, dont il attend le compte rendu. */
  private missions: Mission[] = [];
  /** Ordres de ce genre pas encore partis (ils attendent peut-être un clic), par identifiant. */
  private recon = new Map<string, Pick<Mission, 'what' | 'target' | 'goal' | 'unitName'>>();
  private followUps: Array<{ mission: Mission; why: Exclude<Nudge, 'lost'> }> = [];
  /** Messages d'une unité envoyée, par identifiant de message. */
  /** Faits notés il y a peu : le même, répété, ne l'est qu'une fois. */
  private recorded = new Map<string, number>();
  private digesting: AbortController | null = null;
  private digestAt = Date.now();
  private pointAt = 0;
  private lastPoint = '';
  private answers = new Map<string, { mission: Mission; answer: Answer }>();
  /** Messages entendus, en attente du tri. */
  private heard: Array<Heard & { m: Message; report: Report | null }> = [];
  /** Ce que le tri a dit d'un message, jusqu'à ce qu'il soit traité. */
  private triaged = new Map<string, { kinds: Case['kinds']; card?: Case['card'] }>();
  /** Situations signalées, encore en cours. */
  private open: Open[] = [];
  /** Suite d'une situation : ce que le joueur répond, par identifiant de message. */
  private sequels = new Map<string, string>();
  /** Dernier feu vert donné à chaque joueur : on le confirme, on ne le répète pas en entier. */
  private cleared = new Map<string, number>();
  private planned = new Map<string, number>();
  private initiativeDue = false;
  private nextInitiative = 0;
  private seenByInitiative = '';
  private heardAt = 0;
  private planning: AbortController | null = null;
  /** Pas de nouveau plan avant cette heure, sauf demande. */
  private planAt = 0;
  private plannedAt = 0;
  /** Ordre reçu dont le plan ne tient pas encore compte. */
  private replan: string | null = null;
  /** Messages qui donnent un ordre, à acquitter de vive voix. */
  private commands = new Set<string>();
  /** Dernière alarme de chaque drapeau, et derniers perks lancés pour le garder. */
  private alarmed = new Map<string, number>();
  private guarded = new Map<string, number>();

  constructor(
    readonly side: Side,
    private readonly store: Store,
    private readonly brain: Brain,
    private readonly onChange: () => void,
    private readonly pace: Pace = PACE,
    ground: Ground | null = null,
    /** Urgence réelle dans un camp ou l'autre. Le blessé est sur le même terrain : personne ne court près de lui. */
    private readonly held: () => boolean = () => this.alerted,
    private readonly discord: DiscordPort | null = null,
    weather: Weather | null = null,
  ) {
    this.commander = new Commander(side, store, onChange, { messages: (m) => this.receive(m), event: (e) => {
        this.record(e.text, e.key);
        if (e.flagId) this.alarmed.set(e.flagId, Date.now());
        this.notice(e);
        if (e.flagId) this.quickPerks();
      }, orders: () => this.takeOrders(), reset: () => this.reset(), ready: () => this.mode !== 'mute' && this.brain.warm() }, ground, weather);
    this.watch = setInterval(() => this.patrol(), pace.watchMs);
  }

  get settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.store.data.settings?.[this.side] };
  }
  private get mode() {
    return this.settings.mode;
  }
  private get binding(): string | null {
    const p = this.commander.state?.profile;
    return p?.team ? `${p.game.id}/${p.team.id}` : null;
  }
  /** Salon en service, ou null. Une autre partie ou une autre équipe le coupe jusqu'à ce que l'orga le confirme. */
  get channelId(): string | null {
    const { channelId, bound } = this.settings.discord;
    return channelId && bound === this.binding ? channelId : null;
  }
  get alerted(): boolean {
    return this.alerts.length > 0;
  }
  /** Sans clic de l'orga. Une urgence encore à l'écran le ramène à la Validation : on n'envoie pas de joueurs courir pendant ce temps. */
  private get autonomous(): boolean {
    return this.mode === 'autonomous' && !this.held();
  }
  private get notes(): string[] {
    return this.store.data.sessions[this.side]?.notes ?? [];
  }

  private get chronicle(): Chronicle {
    return this.store.data.sessions[this.side]?.chronicle ?? EMPTY;
  }

  private get plan(): MissionPlan | null {
    return this.store.data.sessions[this.side]?.plan ?? null;
  }
  private keepPlan(plan: MissionPlan): void {
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.plan = plan;
    });
    this.onChange();
  }

  view(): CampView {
    this.expire();
    return { ...this.commander.view(), settings: this.settings, journal: this.journal, proposals: this.proposals, alerts: this.alerts, notes: this.notes, chronicle: { ...this.chronicle, facts: this.chronicle.facts.slice(-SHOWN_FACTS) }, plan: this.plan && planText(this.plan), silence: this.silence(), held: this.held(), discord: { active: this.channelId !== null, channel: this.channelId ? (this.discord?.channel(this.channelId) ?? null) : null }, thinking: this.thinking !== null };
  }

  configure(patch: Partial<Settings>): void {
    const before = this.settings.combatZoneId;
    if (patch.discord) {
      const { binding } = this;
      if (patch.discord.channelId && !binding) throw new ApiError(409, 'NO_GAME', 'Rejoignez d\'abord la partie : le salon est choisi pour une équipe précise.');
      patch = { ...patch, discord: { ...patch.discord, bound: binding ?? '' } };
      if (patch.discord!.channelId !== this.channelId) {
        this.room = [];
        this.discordAsked = [];
      }
    }
    this.store.update((d) => {
      d.settings = { ...d.settings, [this.side]: { ...this.settings, ...patch } };
    });
    if (patch.mode === 'mute') this.silenceNow();
    // Passer en Autonome n'accepte pas ce qui attendait un clic : l'IA le renverrait, et un clic ferait un doublon.
    if (patch.mode === 'autonomous') for (const p of this.proposals.splice(0)) this.log('refused', `${p.plan.text} (abandonné : passage en Autonome)`);
    if (patch.sitrepMinutes !== undefined) this.planSitrep();
    // Autre zone de combat : le plan fait pour l'ancienne ne vaut plus rien.
    if (patch.combatZoneId !== undefined && patch.combatZoneId !== before) {
      this.planning?.abort();
      this.planning = null;
      this.planAt = 0;
      this.store.update((d) => delete d.sessions[this.side]?.plan);
    }
    this.onChange();
  }

  /** Au lancement et dans une nouvelle partie, c'est l'orga qui redonne l'autonomie. */
  validate(): void {
    if (this.mode === 'autonomous') this.configure({ mode: 'validation' });
  }

  /** Consigne de l'orga, écrite dans la web app. */
  talk(text: string): void {
    if (isEmergency(text, emergencyWords(this.store.data))) {
      this.alert('Vous', text, null);
      throw new ApiError(409, 'EMERGENCY', `${EMERGENCY_REPLY} L'IA n'a pas été appelée.`);
    }
    const silence = this.mode === 'mute' ? 'il est en mode Muet' : this.silence();
    if (silence) throw new ApiError(409, 'SILENT', `Le commandant se tait : ${silence}.`);
    this.log('received', `Vous : ${text}`);
    this.record(`Consigne de l'orga : ${quote(text)}`);
    // Une mission se prépare : le plan donnera les ordres, pas une réponse à chaud.
    const t = plain(text);
    if (this.settings.missionPlan && this.ready && !/\?\s*$/.test(text) && (GIVES_MISSION.test(t) || ASKS_PLAN.test(t))) {
      void this.makePlan(demand('L\'orga', text));
      return;
    }
    this.directives.push(text);
    this.schedule(0);
  }

  async decide(id: string, accept: boolean): Promise<void> {
    this.expire();
    const p = this.proposals.find((x) => x.id === id);
    if (!p) throw new ApiError(404, 'NOT_FOUND', 'Cette proposition n\'existe plus.');
    if (accept) {
      const silence = this.silence();
      if (silence) throw new ApiError(409, 'SILENT', `Rien ne part : ${silence}.`);
    }
    // Retirée d'abord : un double clic n'envoie qu'une fois.
    this.proposals = this.proposals.filter((x) => x !== p);
    this.onChange();
    if (!accept) return this.log('refused', `${p.plan.text} (refusé par vous)`);
    const { state, limits, ground } = this.commander.situation();
    // L'autre commandant a pu parler pendant que la proposition attendait.
    const skew = this.commander.clockSkew;
    const theirs = p.plan.path === 'orders' ? orderProblem(state!, unitOf(p.plan), Date.now() + skew, { since: Date.parse(p.at) + skew }) : null;
    const problem = theirs ?? planProblem({ state: state!, limits, ground }, p.plan);
    if (problem) {
      this.log('refused', `${p.plan.text} : ${problem}`);
      throw new ApiError(409, 'REFUSED', `Refusé : ${problem}.`);
    }
    // Panne de réseau : la proposition revient, avec le même identifiant, donc sans doublon possible.
    if ((await this.send(p.plan)) === 'offline') {
      this.proposals.push(p);
      this.onChange();
      throw new ApiError(502, 'NETWORK', 'Serveur MapLink injoignable : la proposition est gardée.');
    }
  }

  dismissAlert(id: string): void {
    this.alerts = this.alerts.filter((a) => a.id !== id);
    this.onChange();
  }

  stop(): void {
    clearInterval(this.watch);
    this.silenceNow();
    this.commander.stop();
  }

  /** Coupe tout de suite : ni appel en cours, ni réponse en attente, ni proposition. */
  private silenceNow(): void {
    if (this.timer) clearTimeout(this.timer.id);
    this.timer = null;
    this.thinking?.abort();
    this.thinking = null;
    this.messages = [];
    this.heard = [];
    this.triaged.clear();
    this.directives = [];
    this.discordAsked = [];
    this.events = [];
    this.proposals = [];
    this.recon.clear();
    this.digesting?.abort();
    this.digesting = null;
    this.planning?.abort();
    this.planning = null;
    this.followUps = [];
    this.replan = null;
    this.commands.clear();
    this.answers.clear();
    this.sequels.clear();
  }

  /** Partie quittée ou équipe changée : rien ne doit suivre le bot de l'autre côté. Les alertes, elles, restent. */
  private reset(): void {
    this.silenceNow();
    this.journal = [];
    this.seen.clear();
    this.sends = [];
    this.warned.clear();
    this.room = [];
    this.known.clear();
    this.alarmed.clear();
    this.guarded.clear();
    this.cleaned.clear();
    this.tired.clear();
    this.announced.clear();
    this.gearAskedAt = 0;
    this.formed.clear();
    this.commander.reports = [];
    this.missions = [];
    this.recorded.clear();
    this.open = [];
    this.digestAt = Date.now();
    this.planAt = 0;
    this.commander.situation().ground?.seen.clear();
    this.pointAt = 0;
    this.lastPoint = '';
    this.last = null;
    this.reportDue = false;
    this.initiativeAt = 0;
    this.validate();
    this.store.update((d) => {
      delete d.sessions[this.side]?.notes;
      delete d.sessions[this.side]?.effort;
      delete d.sessions[this.side]?.chronicle;
      delete d.sessions[this.side]?.plan;
      delete d.sessions[this.side]?.night;
      delete d.sessions[this.side]?.squads;
    });
  }

  private log(kind: Entry['kind'], text: string): void {
    this.journal = [...this.journal, { id: randomUUID(), at: new Date().toISOString(), kind, text }].slice(-MAX_JOURNAL);
    this.onChange();
  }

  private expire(): void {
    const old = this.proposals.filter((p) => Date.now() - Date.parse(p.at) > STALE_MS);
    if (!old.length) return;
    this.proposals = this.proposals.filter((p) => !old.includes(p));
    for (const p of old) this.journal.push({ id: randomUUID(), at: new Date().toISOString(), kind: 'refused', text: `${p.plan.text} (sans réponse de votre part, périmé)` });
  }

  /** Pourquoi il doit se taire, ou null. */
  private silence(): string | null {
    const { state } = this.commander;
    if (!state?.live) return 'pas de liaison avec la partie';
    if (this.commander.offline) return 'liaison coupée';
    if (state.orders.some((o) => o.kind === 'stop')) return 'arrêt de jeu en cours';
    const status = state.live.gameStatus;
    if (status === 'running' || status === 'open') return null;
    return { paused: 'partie en pause', draft: 'partie en préparation' }[status as string] ?? 'partie terminée';
  }

  /* ---------- Écoute ---------- */

  /** Ordres de MapLink qui l'attendent : accusés, gardés en mémoire, puis exécutés. En Muet, il ne les a pas lus : rien n'est accusé. */
  private takeOrders(): void {
    const { state } = this.commander;
    if (!state || this.mode === 'mute') return;
    const me = state.profile.membershipId;
    const now = Date.now() + this.commander.clockSkew;
    for (const o of state.orders) {
      if (o.kind !== 'order' || o.senderMembershipId === me || !o.recipients.some((r) => r.membershipId === me && !r.ackAt) || now - Date.parse(o.createdAt) > ORDER_AGE_MS) continue;
      this.commander.acknowledge(o);
      if (this.seen.has(o.id)) continue;
      this.seen.add(o.id);
      const m = asMessage(o);
      this.log('received', `Ordre de ${o.senderName}, accusé de réception envoyé : ${o.body}`);
      if (isEmergency(o.body, emergencyWords(this.store.data))) {
        void this.emergency(m);
        continue;
      }
      const planned = this.hold(m, o.position && [o.position.lon, o.position.lat]);
      const silence = this.silence();
      if (silence) this.log('decided', `Ordre gardé pour la suite : ${silence}`);
      else if (!planned) {
        if (o.senderMembershipId === null) this.directives.push(o.body);
        else {
          this.commands.add(m.id);
          this.messages.push(m);
        }
        this.schedule(0);
      }
    }
  }

  /** Garde un ordre pour toutes les décisions à venir. Vrai : c'est une mission, le nouveau plan suffit à y répondre. */
  private hold(m: Message, position: LonLat | null = null): boolean {
    const { state } = this.commander;
    if (!state) return false;
    const now = Date.now() + this.commander.clockSkew;
    const rank = m.senderMembershipId === null ? 'orga' : peers(state).some((p) => p.membershipId === m.senderMembershipId) ? 'chief' : 'player';
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.standing = keepStanding(s.standing ?? [], { id: m.id, at: now, by: m.senderName, rank, text: m.body, position }, now);
    });
    this.record(`Ordre reçu de ${m.senderName} : ${quote(m.body)}`);
    this.heardAt = Date.now();
    if (!this.settings.missionPlan || !this.ready) return false;
    const t = plain(m.body);
    if (rank !== 'player' && (GIVES_MISSION.test(t) || ASKS_PLAN.test(t))) {
      this.confirm(m, 'je refais le plan là-dessus. Ordres dans un instant');
      void this.makePlan(demand(m.senderName, m.body));
      return true;
    }
    if (changesPlan(m.body)) this.replan = demand(m.senderName, m.body);
    return false;
  }

  /** « Reçu » de vive voix, dit par le code. */
  private confirm(m: Message, what: string): void {
    const ctx = this.commander.situation();
    const channel = m.channel === 'dm' ? 'dm' : m.channel === 'command' ? 'command' : 'team';
    const said = ctx.state && planAction({ type: 'say', channel, to: channel === 'dm' ? m.senderName : null, text: `${m.senderName}, reçu : ${what}.` }, { ...ctx, state: ctx.state });
    if (said && 'plan' in said) void this.execute(said.plan);
  }

  /** Verrou et alarme des drapeaux à nous, drone sur un contact frais : trop urgent, ou trop régulier, pour attendre une décision de l'IA. */
  private quickPerks(): void {
    const { state, refs, ...ctx } = this.commander.situation();
    if (!state || !this.ready || !hasPerks(state)) return;
    const real = Date.now();
    const now = real + this.commander.clockSkew;
    const recent = (at: number, ms: number) => real - at < ms;
    if ([...this.guarded.values()].some((at) => recent(at, GUARD_GAP_MS / this.pace.haste)) || this.proposals.some((p) => p.plan.path?.startsWith('perks/flag'))) return;
    const foes = [
      ...this.commander.reports.filter((r) => r.hostile && r.p && now - r.at < THREAT_MS).map((r) => r.p!),
      ...state.droneContacts.filter((c) => now - Date.parse(c.seenAt) < THREAT_MS).map((c): LonLat => [c.lon, c.lat]),
    ];
    const g = flagGuard(state, foes, new Set([...this.alarmed].filter(([, at]) => recent(at, THREAT_MS)).map(([id]) => id)), now);
    // Lancé il y a peu sans qu'on le voie en cours : brouillé, ou perdu en route. Pas de second achat tout de suite.
    if (!g) {
      const eye = recent(this.guarded.get('drone') ?? 0, EYE_GAP_MS) || this.proposals.some((p) => p.plan.path?.startsWith('perks/')) ? null : contactEye(state, now);
      const look = eye && planAction({ type: 'perk', perk: 'drone', place: { ref: 'X0', bearingDeg: null, distanceM: null } }, { ...ctx, state, refs, now, places: new Map([...ctx.places, ['X0', eye.at]]) });
      if (!look || 'refused' in look) return;
      this.guarded.set('drone', real);
      this.log('decided', `Drone sur le contact signalé par ${eye.by}.`);
      return void this.execute(look.plan);
    }
    if (recent(this.guarded.get(`${g.perk}:${g.flag.id}`) ?? 0, 3 * 60_000)) return;
    const ref = refs.of('F', g.flag.id);
    const done = planAction({ type: 'perk', perk: g.perk, place: { ref, bearingDeg: null, distanceM: null } }, { ...ctx, state, refs, now, places: new Map([...ctx.places, [ref, g.flag.position as LonLat]]) });
    if ('refused' in done) return;
    this.guarded.set(`${g.perk}:${g.flag.id}`, real);
    this.log('decided', `Drapeau ${quote(g.flag.name)} : ${g.why}.`);
    void this.execute(done.plan);
  }

  private receive(list: readonly Message[]): void {
    const { state } = this.commander;
    if (!state) return;
    const { membershipId, callsign, nickname } = state.profile;
    const words = emergencyWords(this.store.data);
    for (const m of list) {
      if (this.seen.has(m.id) || m.senderMembershipId === membershipId) continue;
      this.seen.add(m.id);
      const age = Date.now() + this.commander.clockSkew - Date.parse(m.createdAt);
      if (isEmergency(m.body, words)) {
        if (age < STALE_MS) void this.emergency(m);
        continue;
      }
      const hazard = m.senderMembershipId && m.channel !== 'staff' ? hazardOf(m.body) : null;
      if (hazard) {
        if (age < STALE_MS) void this.hazard(m, hazard);
        continue;
      }
      // Seul avec le commandant dans l'équipe : une question ne peut être que pour lui.
      const alone = /\?\s*$/.test(m.body) && (m.channel === 'team' || m.channel === 'command') && !(state.live?.members ?? []).some((x) => x.membershipId !== membershipId && x.membershipId !== m.senderMembershipId && x.teamId === state.profile.team?.id && x.status !== 'out');
      const called = alone || m.channel === 'dm' || calls(m.body, callsign ?? nickname) || (m.channel === 'command' && /\?|^\s*(o[uù]|que|quoi|qui|quand|comment|combien|pourquoi|est-ce)\b/i.test(m.body));
      if (m.channel === 'staff' || age > OLD_QUESTION_MS || this.mode === 'mute') continue;
      const talk = m.channel === 'team' || m.channel === 'command' || m.channel === 'dm';
      this.heardAt = Date.now();
      if (talk && (this.cleanUp(m) || this.plotAmbush(m) || this.plotRoute(m) || this.plotObservation(m) || this.plotPatrol(m) || this.plotGoal(m))) continue;
      if (talk && this.settings.contactSheet) void this.readSheet(m).catch((err: unknown) => (err instanceof BrainError ? undefined : console.error(err)));
      if (talk && this.hearSquad(m)) continue;
      // « On a des lampes » n'est pas une lumière suspecte.
      const geared = talk ? this.hearGear(m) : null;
      const commanded = !geared && (called || m.senderMembershipId === null) && !this.kindsOf(m).length && isCommand(m.body);
      // « Envoyez Charlie reconnaître ce contact » ne signale rien de neuf : sans distance, un ordre n'est pas un compte rendu.
      const report = talk && !geared && !(commanded && !/\d\s*m/i.test(m.body)) ? this.note(m) : null;
      if (report && !commanded && this.turnedHostile(m)) {
        this.takeInitiative(m, report);
        continue;
      }
      if (report && !commanded && this.takeInitiative(m, report)) continue;
      const kinds = m.channel === 'orga' ? [] : this.follow(m, report);
      if (geared?.reply && !kinds.length) this.sequels.set(m.id, geared.reply);
      if (talk && this.greenLight(m)) continue;
      if (commanded) {
        if (this.hold(m)) {
          this.log('received', `${m.senderName} : ${m.body}`);
          continue;
        }
        this.commands.add(m.id);
      }
      if (called && talk && this.settings.missionPlan && this.ready && ASKS_PLAN.test(plain(m.body)) && !/\?\s*$/.test(m.body)) {
        this.log('received', `${m.senderName} : ${m.body}`);
        this.confirm(m, 'je refais le plan');
        void this.makePlan(demand(m.senderName, m.body));
        continue;
      }
      // « Peux-tu tracer l'itinéraire ? », sans appeler le commandant : la demande est pour lui.
      const asked = called || commanded || (this.ready && (kinds.length > 0 || this.sequels.has(m.id) || (talk && asksDrawing(m.body))));
      const answered = m.channel === 'team' || m.channel === 'command' || m.channel === 'dm' ? this.answer(m) : null;
      const secret = m.channel === 'dm' ? '[en privé] ' : '';
      if (answered === 'report') this.record(`${secret}Compte rendu de ${m.senderName}, envoyé voir ${this.answers.get(m.id)!.mission.what} : ${quote(m.body)}`);
      else if (report) this.record(`${secret}${this.reportFact(report)}`, `report:${report.byId}:${report.what}:${report.distanceM}:${report.bearingDeg}`);
      else if (chatEvent(m) || directed(kinds)) this.record(`${m.senderName} écrit : ${quote(m.body)}`, `chat:${m.senderMembershipId}`);
      else if (m.channel === 'command' && peers(state).some((p) => p.membershipId === m.senderMembershipId)) this.record(`${m.senderName}, l'autre commandant, écrit : ${quote(m.body)}`);
      if (answered && !asked && (answered === 'ack' || answered === 'wait')) continue;
      // La demande de tir n'attend pas ; indices, comptes rendus, suites et questions sur le passé ont déjà leur chemin.
      const plainTalk = !kinds.includes('fire') && !answered && !this.sequels.has(m.id) && !(report && !report.hostile) && !asksPast(m.body) && !asksDrawing(m.body);
      if (plainTalk && m.senderMembershipId && ['team', 'command', 'dm'].includes(m.channel) && this.ready) {
        this.heard.push({ m, called, report });
        this.schedule(this.pace.groupMs);
        continue;
      }
      if (!asked && !answered && !(report && !report.hostile && this.ready && this.fresh(report))) {
        const event = report && !report.hostile ? null : chatEvent(m);
        if (event) this.notice(event);
        continue;
      }
      this.log('received', `${m.senderName} : ${m.body}`);
      const silence = this.silence();
      if (silence) {
        this.log('refused', `Pas de réponse : ${silence}`);
        continue;
      }
      this.messages.push(m);
      this.schedule(this.pace.groupMs);
    }
  }

  /**
   * « Confirmé comme ennemi », « passez les marqueurs en hostiles » : la marque est déjà changée, le code le dit. Essayé :
   * le modèle retirait alors les marqueurs, ou refusait au nom d'un doute levé.
   */
  private turnedHostile(m: Message): boolean {
    const { state } = this.commander;
    const t = plain(m.body);
    if (!state || !this.ready || /\?\s*$/.test(m.body) || ENGAGE.test(t) || !/\b(?:confirm\w* (?:comme |en )?(?:des )?(?:ennemi\w*|hostiles?)|en (?:ennemi|hostile)s?)\b/.test(t)) return false;
    const ctx = this.commander.situation();
    if (!ctx.state) return false;
    this.log('received', `${m.senderName} : ${m.body}`);
    const said = planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text: `${m.senderName}, copié : ennemi confirmé, c'est passé en hostile sur la carte. Gardez le visuel et dites-moi s'il bouge.` }, { ...ctx, state: ctx.state });
    if ('plan' in said) void this.execute(said.plan);
    this.record(`${m.senderName} : ${quote(m.body)}`);
    return true;
  }

  /**
   * Un chef offensif n'attend pas qu'on le lui demande : ennemi armé situé, il prépare lui-même l'embuscade et le repli.
   * Une fois par affaire : tant que ses marques sont sur la carte, il ne les déplace pas.
   */
  private takeInitiative(m: Message, report: Report): boolean {
    const { state } = this.commander;
    const { style, boldness } = this.settings.persona;
    if (!state || (style !== 'offensive' && boldness < 7) || !report.hostile || !report.p || report.what === 'Piège' || !symbolOf(report.text ?? '')?.armed) return false;
    // Une autre affaire en cours (civil, blessé, demande de tir) passe devant.
    if (ENGAGE.test(plain(m.body)) || directed(this.kindsOf(m))) return false;
    const me = state.profile.membershipId;
    if (state.objects.some((o) => o.ownerMembershipId === me && (o.label === AMBUSH || o.label === RALLY))) return false;
    if (Date.now() - (this.planned.get(report.byId) ?? 0) < 5 * 60_000) return false;
    this.planned.set(report.byId, Date.now());
    return this.plotAmbush(m, true);
  }

  /**
   * « Menace éliminée », « tu peux supprimer la flèche » : le code retire ses propres marques, jamais celles des joueurs.
   * Essayé : le modèle lisait « menace éliminée » comme une menace, et refusait de nettoyer.
   */
  private cleanUp(m: Message): boolean {
    const { state, reports } = this.commander;
    if (!state || !this.ready || /\?\s*$/.test(m.body) && !/\b(?:peux|peut|pouvez|pourr\w+)\b/i.test(m.body)) return false;
    const t = plain(m.body);
    // Parti : on retire sa marque. Avec une distance, il a seulement bougé, et le signalement le replace.
    const gone = !/\b(?:pas|non|toujours)\b/.test(t) && geometry(m.body).distanceM === null && /\b(?:il|elle|ils|elles|vehicule|cible|ennemi\w*|occupant|individu)\b.{0,60}\b(?:partie?s?|reparti\w*|a fui|ont fui|disparue?s?|quitte la zone|(?:a|ont) pris (?:la )?(?:direction|fuite))\b/.test(t);
    const done = !/\b(?:pas|non|toujours)\b/.test(t) && /(?:mission (?:est )?accompli\w*|embuscade (?:est )?(?:reussie?|terminee?))|\b(?:(?:menace|cible|ennemis?|hostiles?|objectif)s? (?:est |sont |a ete |ont ete )?(?:elimin\w+|neutralis\w+|trait\w+|abattu\w*)|(?:on a )?(?:elimine|neutralise) (?:la |les |l )?(?:menace|cible|ennemis?))\b/.test(t);
    const erase = /\b(?:supprim\w+|efface\w*|retire[rz]?|enleve[rz]?|nettoie\w*)\b.{0,60}\b(?:fleches?|axes?|cercles?|zones?|marqueurs?|marques?|points?|lumieres?|contacts?|dessins?|traces?|cartes?|tout)\b/.test(t) || /\b(?:marqueurs?|marques?|fleches?|points? de repli|embuscade|zones?|cercles?)\b.{0,30}\b(?:retire\w*|supprim\w*|enleve\w*|efface\w*)\b/.test(t);
    if (!done && !erase && !gone) return false;
    const me = state.profile.membershipId;
    const all = distinct(state);
    const own = all.filter((o) => o.ownerMembershipId === me && o.style.affiliation !== 'friend');
    const arrows = all.filter((o) => o.ownerMembershipId === me && o.kind === 'arrow');
    // Nos propres poses (embuscade, repli, itinéraire) sont alliées : elles finissent avec l'affaire.
    const ours = all.filter((o) => o.ownerMembershipId === me && [AMBUSH, RALLY, ROUTE, OBSERVE, PATROL_ROUTE].includes(o.label ?? '') || (o.label ?? '').startsWith(`${PATROL} `));
    const named = /\brepli\b/.test(t) ? RALLY : /\bembuscade\b/.test(t) && !done ? AMBUSH : null;
    const wanted = (o: MapObject) =>
      named ? o.label === named :
      /\b(?:tout|cartes?|marques|dessins)\b/.test(t) ||
      (/\b(?:fleches?|axes?|traces?)\b/.test(t) && (o.kind === 'arrow' || o.kind === 'line')) ||
      (/\b(?:cercles?|zones?)\b/.test(t) && (o.kind === 'circle' || o.kind === 'polygon')) ||
      (/\b(?:marqueurs?|points?|lumieres?|contacts?)\b/.test(t) && o.kind === 'marker');
    // Menace traitée sans autre précision : ce qui est autour du point signalé par ce joueur ; sans point connu, tout.
    const spot = reports.filter((r) => r.byId === m.senderMembershipId && r.p).at(-1)?.p;
    const closest = spot && own.filter((o) => o.kind === 'marker' && distance(middle(o.geometry), spot) < CLEAR_M).sort((a, b) => distance(middle(a.geometry), spot) - distance(middle(b.geometry), spot))[0];
    const list = done
      ? [...new Set([...own.filter((o) => !spot || distance(middle(o.geometry), spot) < CLEAR_M), ...arrows, ...ours])]
      : erase
        ? [...new Set([...own, ...arrows, ...ours])].filter(wanted)
        : closest ? [closest] : [];
    if (gone && !done && !erase && !list.length) return false;
    this.log('received', `${m.senderName} : ${m.body}`);
    const ctx = this.commander.situation();
    const full = { ...ctx, state: ctx.state! };
    for (const o of list) {
      const plan = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, full);
      if ('plan' in plan) void this.execute(plan.plan);
      else this.log('refused', `Retrait de ${o.label} : ${plan.refused}`);
    }
    if (done || gone) this.commander.reports = reports.filter((r) => r.byId !== m.senderMembershipId || (gone && !done && r !== reports.filter((x) => x.byId === m.senderMembershipId && x.p).at(-1)));
    if (done || gone) this.open = this.open.filter((o) => o.c.m.senderMembershipId !== m.senderMembershipId);
    const text = `${m.senderName}, bien reçu${done ? ', menace traitée' : gone ? ', il est parti' : ''}. ${list.length ? 'Je nettoie la carte.' : 'Je n\'ai aucune marque à moi à retirer.'}${done || gone ? ' Restez vigilants et dites-moi ce que vous voyez.' : ''}`;
    const said = planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text }, full);
    if ('plan' in said) void this.execute(said.plan);
    this.record(`${m.senderName} : ${quote(m.body)}`);
    return true;
  }

  /**
   * « Préparez-moi une embuscade avec un point de repli » : le code choisit les deux sur le terrain et les marque. Sans
   * signalement situé, l'IA répond comme d'habitude.
   */
  private plotAmbush(m: Message, unasked = false): boolean {
    const { state, reports } = this.commander;
    const t = plain(m.body);
    if (!state || !this.ready) return false;
    if (!unasked && (!/\b(?:embuscade|point de repli)\b/.test(t) || !/\b(?:prepar\w*|propos\w*|plac\w*|pose\w*|met\w*|donn\w*|indiqu\w*|marqu\w*|trouv\w*|besoin|demand\w*|pouvez|peux|peut)\b/.test(t))) return false;
    const now = Date.now() + this.commander.clockSkew;
    const from = this.positionOf(m.senderMembershipId, now);
    const recent = reports.filter((r) => r.p && r.what !== 'Piège' && now - r.at < 20 * 60_000);
    const foe = (recent.filter((r) => r.byId === m.senderMembershipId).at(-1) ?? recent.at(-1))?.p;
    if (!from || !foe) return false;
    const ctx = this.commander.situation();
    if (!ctx.state) return false;
    if (!unasked) this.log('received', `${m.senderName} : ${m.body}`);
    const found = ctx.ground?.ambush(from, foe) ?? { post: null, rally: null };
    // Sans terrain : le repli est derrière eux, à l'opposé de l'ennemi.
    const marks = [
      { at: found.post, icon: 'hide-point', label: AMBUSH },
      // Près du bord de l'emprise, un repli plus court vaut mieux que rien.
      { at: found.rally ?? [AWAY_M, AWAY_M / 2, AWAY_M / 4].map((d) => destination(from, bearing(foe, from), d)).find((p) => mayGo({ ...ctx, state }, p)) ?? null, icon: 'rally-point', label: RALLY },
    ] as const;
    const me = state.profile.membershipId;
    const before = state.objects.filter((o) => o.ownerMembershipId === me && marks.some((x) => x.label === o.label));
    const told: string[] = [];
    for (const x of marks) {
      if (!x.at) continue;
      const full = { ...ctx, state: ctx.state, places: new Map([...ctx.places, ['X0', x.at] as const]) };
      const plan = planAction({ type: 'addMarker', icon: x.icon, affiliation: 'friend', label: x.label, comment: '', place: { ref: 'X0', bearingDeg: null, distanceM: null }, to: null }, full);
      if (!('plan' in plan)) {
        this.log('refused', `${x.label} : ${plan.refused}`);
        continue;
      }
      void this.execute(plan.plan);
      told.push(`${x.label.toLowerCase()} à ${Math.round(distance(from, x.at) / 10) * 10} m, azimut ${Math.round(bearing(from, x.at)) % 360}`);
    }
    for (const o of before) {
      const old = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, { ...ctx, state: ctx.state });
      if ('plan' in old) void this.execute(old.plan);
    }
    const text = told.length
      ? `${m.senderName}, c'est sur la carte, depuis vous : ${told.join(' ; ')}.${found.post ? '' : ' Pas de poste d\'embuscade sûr trouvé : choisissez un couvert avec vue sur eux.'} ${unasked ? ' Installez-vous et dites-moi « en position » : je vous donne le feu vert.' : ' Ouvrez le feu à mon ordre ou si vous êtes repérés, puis repli.'}`
      : `${m.senderName}, je n'ai pas de point sûr à vous donner ici : choisissez un couvert et un repli à l'opposé d'eux.`;
    const say = planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text }, { ...ctx, state: ctx.state });
    if ('plan' in say) void this.execute(say.plan);
    this.record(`${m.senderName} : ${quote(m.body)}`);
    return true;
  }

  /**
   * « Trace-nous un itinéraire » : calculé sur le terrain (couvert, pente, eau, vue de l'ennemi), tracé et annoncé par le
   * code. Sans but connu ou sans terrain à cet endroit, l'IA répond comme d'habitude.
   */
  /** À qui montrer ce qui ne concerne que ce joueur : son unité, ou lui seul s'il n'en a pas. */
  private groupOf(m: Message): string | null {
    const unit = this.unitOfMember(m.senderMembershipId);
    return unit ? this.commander.situation().refs.of('U', unit.id) : m.senderName;
  }

  /** Joueurs derrière un destinataire de repère, ou null : toute l'équipe. */
  private readers(to: string | null): string[] | null {
    const { state, refs } = this.commander.situation();
    if (!state || to === null) return null;
    const unitId = refs.idOf(to);
    if (unitId) return readersOf(state, unitId);
    const man = state.live?.members.find((x) => x.teamId === state.profile.team?.id && [x.callsign, x.nickname].includes(to));
    return man ? [man.membershipId] : null;
  }

  /** Pose les repères du code et retire ceux qu'ils remplacent, sauf ceux d'une autre squad. Rend ceux qui sont partis. */
  private place(marks: ReadonlyArray<{ at: LonLat; icon: 'hide-point' | 'waypoint-point'; label: string; to: string | null }>, replaces: (label: string) => boolean): LonLat[] {
    const ctx = this.commander.situation();
    const { state } = ctx;
    if (!state) return [];
    const seen = marks.map((x) => this.readers(x.to));
    const before = distinct(state).filter((o) => o.ownerMembershipId === state.profile.membershipId && replaces(o.label ?? '') && seen.some((ids) => shownTo(state, o, ids)));
    for (const o of before) {
      const old = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, { ...ctx, state });
      if ('plan' in old) void this.execute(old.plan);
    }
    return marks.flatMap((x) => {
      const full = { ...ctx, state, places: new Map([...ctx.places, ['X0', x.at] as const]) };
      const plan = planAction({ type: 'addMarker', icon: x.icon, affiliation: 'friend', label: x.label, comment: '', place: { ref: 'X0', bearingDeg: null, distanceM: null }, to: x.to }, full);
      if (!('plan' in plan)) {
        this.log('refused', `${x.label} : ${plan.refused}`);
        return [];
      }
      void this.execute(plan.plan);
      return [x.at];
    });
  }

  private reply(m: Message, text: string): void {
    const ctx = this.commander.situation();
    if (ctx.state) {
      const say = planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text }, { ...ctx, state: ctx.state });
      if ('plan' in say) void this.execute(say.plan);
    }
    this.record(`${m.senderName} : ${quote(m.body)}`);
  }

  /** « Envoyez Charlie observer le Fort » : un ordre pour une autre unité. Un poste marqué près de celui qui parle n'y répond pas. */
  private sendsOther(m: Message): boolean {
    const { state } = this.commander;
    return !!state && isCommand(m.body) && namedUnit(state, m.body, this.unitOfMember(m.senderMembershipId)) !== null;
  }

  /** « Où je me mets en observation ? » : le code choisit sur le terrain, le marque et dit où c'est. */
  private plotObservation(m: Message): boolean {
    const t = plain(m.body);
    if (!this.commander.state || !this.ready || !/\b(?:observ\w*|guet|guetter|surveill\w*)\b/.test(t) || !ASKS.test(t) || this.sendsOther(m)) return false;
    const now = Date.now() + this.commander.clockSkew;
    const from = this.positionOf(m.senderMembershipId, now);
    if (!from) return false;
    const foe = this.commander.reports.filter((r) => r.p && r.what !== 'Piège' && now - r.at < 20 * 60_000).at(-1)?.p ?? null;
    const way = BEARINGS.find(([re]) => re.test(t))?.[1];
    const toward = way === undefined ? (foe ?? from) : destination(from, way, 250);
    const ctx = this.commander.situation();
    // Rien de bon sur le terrain : un point permis en retrait vaut mieux que pas de marqueur, mais on le dit.
    const back = foe ? bearing(foe, from) : (way ?? 0);
    const found = ctx.ground?.observe(from, toward, foe)
      ?? [60, 40, 20].flatMap((d) => [0, 30, -30].map((off) => destination(from, back + off, d))).filter((p) => mayGo({ ...ctx, state: ctx.state! }, p) && !ctx.ground?.problem(p, true)).map((at) => ({ at, sees: false }))[0]
      ?? null;
    this.log('received', `${m.senderName} : ${m.body}`);
    const posed = found ? this.place([{ at: found.at, icon: 'hide-point', label: OBSERVE, to: this.groupOf(m) }], (l) => l === OBSERVE) : [];
    this.reply(m, posed.length
      ? `${m.senderName}, poste d'observation marqué à ${Math.round(distance(from, found!.at) / 10) * 10} m, azimut ${Math.round(bearing(from, found!.at)) % 360}.${found!.sees ? '' : ' Je ne garantis pas la vue de là : ajustez de quelques mètres.'} Approchez à couvert, restez en retrait, et vérifiez sur place : vous avez le dernier mot.`
      : `${m.senderName}, je n'ai pas de poste d'observation sûr à vous marquer ici : prenez un couvert en retrait avec vue ${toward === from ? 'sur le secteur' : 'vers eux'} et dites-moi où vous êtes.`);
    return true;
  }

  /** Points de passage autour de `center`, permis et praticables, reliés par une flèche. Vide : rien de convenable. */
  private patrolAround(center: LonLat, to: string | null): LonLat[] {
    const ctx = this.commander.situation();
    if (!ctx.state) return [];
    const foes = this.commander.reports.filter((r) => r.p && r.what !== 'Piège' && Date.now() + this.commander.clockSkew - r.at < 20 * 60_000).map((r) => r.p!);
    // On ne fait passer personne sur un contact.
    const fine = (p: LonLat) => foes.every((f) => distance(f, p) >= DANGER_M) && mayGo({ ...ctx, state: ctx.state! }, p) && !ctx.ground?.problem(p, true);
    const points = [0, 90, 180, 270].flatMap((deg) => {
      const p = PATROL_M.flatMap((d) => [0, 25, -25].map((off) => destination(center, deg + off, d))).find(fine);
      return p ? [p] : [];
    });
    if (points.length < 2) return [];
    const posed = this.place(points.map((at, i) => ({ at, icon: 'waypoint-point', label: `${PATROL} ${i + 1}`, to })), (l) => l === PATROL_ROUTE || l.startsWith(`${PATROL} `));
    if (posed.length < 2) return posed;
    const full = { ...ctx, state: ctx.state, places: new Map([...ctx.places, ...[...posed, posed[0]!].map((p, i) => [`X${i}`, p] as const)]) };
    const arrow = planAction(shape('arrow', [...posed, posed[0]!], PATROL_ROUTE, 'friend', to).action, full);
    if ('plan' in arrow) void this.execute(arrow.plan);
    else this.log('refused', `${PATROL_ROUTE} : ${arrow.refused}`);
    return posed;
  }

  /** « Organise une patrouille » : les points de passage sur la carte. */
  private plotPatrol(m: Message): boolean {
    const t = plain(m.body);
    if (!this.commander.state || !this.ready || !/\bpatrouill\w*\b|\bpoints? de passage\b/.test(t) || !ASKS.test(t) || this.sendsOther(m)) return false;
    const from = this.positionOf(m.senderMembershipId, Date.now() + this.commander.clockSkew);
    if (!from) return false;
    this.log('received', `${m.senderName} : ${m.body}`);
    const points = this.patrolAround(from, this.groupOf(m));
    this.reply(m, points.length
      ? `${m.senderName}, patrouille sur la carte : ${points.map((p, i) => `point ${i + 1} à ${Math.round(distance(from, p) / 10) * 10} m, azimut ${Math.round(bearing(from, p)) % 360}`).join(' ; ')}. Faites-les dans l'ordre et rendez compte à chacun.`
      : `${m.senderName}, je ne trouve pas de points de passage sûrs autour de vous : dites-moi quel secteur patrouiller.`);
    return true;
  }

  /** « Pouvez-vous marquer la carte ? » : le lieu de son dernier ordre, marqué par le code. Sans ordre, l'IA choisit le lieu. */
  private plotGoal(m: Message): boolean {
    const { state } = this.commander;
    if (!state || !this.ready || !asksMark(m.body) || /\b(?:evit\w*|tenir|axes?|fleches?|itineraires?|perimetres?)\b/.test(plain(m.body))) return false;
    const now = Date.now() + this.commander.clockSkew;
    const last = state.orders
      .filter((o) => o.kind === 'order' && o.position && o.senderMembershipId === state.profile.membershipId && o.recipients.some((r) => r.membershipId === m.senderMembershipId) && now - Date.parse(o.createdAt) < 30 * 60_000)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).at(-1);
    if (!last?.position) return false;
    const at: LonLat = [last.position.lon, last.position.lat];
    const from = this.positionOf(m.senderMembershipId, now);
    const label = `${GOAL} ${m.senderName}`.slice(0, 40);
    this.log('received', `${m.senderName} : ${m.body}`);
    const posed = this.place([{ at, icon: 'waypoint-point', label, to: this.groupOf(m) }], (l) => l === label);
    this.reply(m, posed.length
      ? `${m.senderName}, c'est marqué sur la carte : « ${label} »${from ? `, à ${Math.round(distance(from, at) / 10) * 10} m de vous, azimut ${Math.round(bearing(from, at)) % 360}` : ''}.`
      : `${m.senderName}, je n'arrive pas à poser ce marqueur. Ouvrez mon dernier ordre et touchez « voir la position ».`);
    return true;
  }

  /** Un ordre d'observation ou de patrouille sans repère sur la carte ne dit pas où aller : le code le pose. */
  private markOrder(plan: Plan): void {
    const { state } = this.commander;
    const at = plan.points[0];
    // Une étape du plan a déjà son repère.
    if (!state || !at || this.plan?.steps.some((s) => s.orders.includes(plan.id))) return;
    const t = plain(plan.text);
    const unitId = unitOf(plan);
    // Un ordre à un joueur sans unité part à l'équipe avec son nom devant : le repère, lui, n'est que pour lui.
    const name = /^Ordre à (.+?) : /.exec(plan.text)?.[1] ?? '';
    const to = unitId ? this.commander.situation().refs.of('U', unitId) : this.readers(name) ? name : null;
    const mine = state.objects.filter((o) => o.ownerMembershipId === state.profile.membershipId && shownTo(state, o, this.readers(to)));
    if (/\b(?:poste|position|point) d observation\b|\ben observation\b|\bsurveill\w*/.test(t)) {
      if (!mine.some((o) => o.label === OBSERVE && distance(middle(o.geometry), at) < SAME_REPORT_M)) this.place([{ at, icon: 'hide-point', label: OBSERVE, to }], (l) => l === OBSERVE);
    } else if (/\bpatrouill\w*/.test(t)) {
      const now = Date.now() + this.commander.clockSkew;
      if (!mine.some((o) => o.label === `${PATROL} 1` && now - Date.parse(o.createdAt) < PATROL_FRESH_MS)) this.patrolAround(at, to);
    } else if (plan.goal && !state.flags.some((f) => f.position && distance(f.position as LonLat, at) < SAME_REPORT_M)) {
      // Un seul repère par unité : celui du nouvel ordre remplace l'ancien. Un drapeau se voit déjà.
      const label = `${GOAL} ${name}`.trim().slice(0, 40);
      this.place([{ at, icon: 'waypoint-point', label, to }], (l) => l === label);
    }
  }

  private plotRoute(m: Message): boolean {
    const { state, reports } = this.commander;
    const t = plain(m.body);
    const asks = /\b(?:itineraire|chemin|route d approche|axe d approche|par ou)\b/.test(t) && /\b(?:trac\w*|propos\w*|conseill\w*|indiqu\w*|donn\w*|montr\w*|quel\w*|par ou|fleche)\b/.test(t);
    if (!state || !this.ready || !(asks || /\btrac\w*\b.{0,20}\bfleche\b/.test(t))) return false;
    const now = Date.now() + this.commander.clockSkew;
    const from = this.positionOf(m.senderMembershipId, now);
    const recent = reports.filter((r) => r.p && now - r.at < 10 * 60_000);
    const said = geometry(m.body);
    const goal = from && said.distanceM !== null && said.bearingDeg !== null
      ? destination(from, said.bearingDeg, said.distanceM)
      : (recent.filter((r) => r.byId === m.senderMembershipId).at(-1) ?? recent.at(-1))?.p;
    if (!from || !goal) return false;
    const ctx = this.commander.situation();
    const foes = recent.filter((r) => r.hostile || r.what !== 'Piège').map((r) => r.p!);
    // On ne mène personne sur l'ennemi : on s'arrête avant.
    const hostile = recent.some((r) => r.hostile && distance(r.p!, goal) < SAME_REPORT_M);
    const end = hostile && distance(from, goal) > 2 * STANDOFF_M ? destination(goal, bearing(goal, from), STANDOFF_M) : goal;
    const route = ctx.ground?.route(from, end, foes);
    if (!route || !ctx.state) return false;
    this.log('received', `${m.senderName} : ${m.body}`);
    const full = { ...ctx, state: ctx.state, places: new Map([...ctx.places, ...route.points.map((p, i) => [`X${i}`, p] as const)]) };
    const me = state.profile.membershipId;
    const to = this.groupOf(m);
    const before = distinct(state).filter((o) => o.ownerMembershipId === me && o.label === ROUTE && shownTo(state, o, this.readers(to)));
    const arrow = planAction(shape('arrow', route.points, ROUTE, 'friend', to).action, full);
    if (!('plan' in arrow)) {
      this.log('refused', `Itinéraire : ${arrow.refused}`);
      return false;
    }
    void this.execute(arrow.plan);
    for (const o of before) {
      const old = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, full);
      if ('plan' in old) void this.execute(old.plan);
    }
    const text = `${m.senderName}, itinéraire tracé : ${route.lengthM} m, environ ${Math.round(route.coveredShare * 100)} % à couvert${end !== goal ? `, arrêt à ${STANDOFF_M} m de la cible` : ''}. Regardez la carte, et vérifiez sur place : vous avez le dernier mot.`;
    const say = planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text }, full);
    if ('plan' in say) void this.execute(say.plan);
    this.record(`${m.senderName} : ${quote(m.body)}`);
    return true;
  }

  /**
   * Un chef offensif ne fait pas attendre : ennemi identifié par le joueur, aucun allié près de la cible, ni civil ni
   * doute en cours, le code donne le feu vert. Essayé : le modèle attendait une autre unité sans fin.
   */
  private greenLight(m: Message): boolean {
    const { state, reports } = this.commander;
    const { style, boldness } = this.settings.persona;
    const t = plain(m.body);
    if (!state || !this.ready || (style !== 'offensive' && boldness < 7) || !ENGAGE.test(t) || /\b(?:pas|aucun\w*|plus) (?:encore )?(?:prets?|en position)\b/.test(t)) return false;
    const now = Date.now() + this.commander.clockSkew;
    const foe = reports.filter((r) => r.byId === m.senderMembershipId && r.hostile && r.what !== 'Piège' && r.p && now - r.at < 10 * 60_000).at(-1);
    if (!foe || this.open.some((o) => (o.kind === 'fire' || o.kind === 'civil') && Date.now() - o.at < OPEN_MS)) return false;
    const ally = state.live?.members.some((x) => x.membershipId !== m.senderMembershipId && x.membershipId !== state.profile.membershipId && x.status !== 'out' && x.position && distance([x.position.lon, x.position.lat], foe.p!) < DANGER_M);
    if (ally) return false;
    this.log('received', `${m.senderName} : ${m.body}`);
    const ctx = this.commander.situation();
    const again = Date.now() - (this.cleared.get(m.senderMembershipId!) ?? 0) < 5 * 60_000;
    this.cleared.set(m.senderMembershipId!, Date.now());
    const text = again
      ? `${m.senderName}, confirmé : le feu vert tient.`
      : `${m.senderName}, feu vert : engagez les cibles que vous avez identifiées, et elles seules. Gardez un chemin de repli et rendez-moi compte.`;
    const said = ctx.state && planAction({ type: 'say', channel: m.channel as 'team' | 'command' | 'dm', to: m.channel === 'dm' ? m.senderName : null, text }, { ...ctx, state: ctx.state });
    if (said && 'plan' in said) void this.execute(said.plan);
    this.record(`Feu vert donné à ${m.senderName} : ${quote(m.body)}`);
    return true;
  }

  /* ---------- Plan de mission ---------- */

  /** Fait avancer le plan : le code suit les positions, l'IA n'est rappelée que s'il en faut un autre. */
  private conduct(now: number): void {
    const { state } = this.commander.situation();
    const { haste } = this.pace;
    if (!this.settings.missionPlan || !state || !this.ready || this.planning || this.thinking || (Date.now() - this.heardAt) * haste < PLAN_QUIET_MS) return;
    const due = Date.now() >= this.planAt;
    const { plan } = this;
    if (this.replan) return void this.makePlan(this.replan);
    if (!plan) {
      if (due) void this.makePlan('Vous n\'avez pas encore de plan.');
      return;
    }
    const step = plan.steps[plan.step];
    const there = step?.tasks.filter((t) => t.arrivedAt !== null).length;
    const at = progress(plan, state, now, haste);
    if (step && there !== step.tasks.filter((t) => t.arrivedAt !== null).length) this.keepPlan(plan);
    if (at === 'start') {
      const goals = step!.tasks.flatMap((t) => t.target ?? []);
      // Pris plus tôt que prévu : ni ordre, ni perk pour rien.
      if (goals.length && goals.every((g) => reached(state, g))) {
        this.log('decided', `Étape ${plan.step + 1} déjà faite : ${step!.goal}`);
        return this.keepPlan({ ...plan, step: plan.step + 1 });
      }
      return void this.startStep(plan);
    }
    if (at === 'done') {
      step!.doneAt = now;
      this.keepPlan({ ...plan, step: plan.step + 1 });
      this.log('decided', `Étape ${plan.step + 1} faite : ${step!.goal}`);
      this.record(`Étape ${plan.step + 1} du plan faite : ${step!.goal}`);
      return;
    }
    if (!due) return;
    const foe = this.commander.reports.filter((r) => r.hostile && r.p && r.at > plan.madeAt).at(-1);
    const lost = setback(state, plan.madeAt);
    const why = {
      finished: 'Toutes les étapes du plan précédent sont faites. Préparez la suite de la mission, sans refaire la même chose.',
      late: `L'étape en cours a pris du retard : ${step?.tasks.filter((t) => t.arrivedAt === null).map((t) => t.unitName).join(', ')} n'est pas arrivé. Choisissez plus près ou autrement.`,
      diverted: 'Une unité a reçu un autre ordre depuis : repartez de la situation actuelle.',
      gone: 'Une unité du plan n\'a plus personne en jeu : repartez avec ce qui reste.',
      stuck: `Sur place, ${step?.tasks.filter((t) => t.target).map((t) => t.unitName).join(', ')} n'arrive pas à prendre l'objectif. Venez plus nombreux, par un autre côté, ou visez-en un autre.`,
      going: lost ?? (step?.tasks.some((t) => brProblem(state, t.at, now)) ? 'La zone du Battle Royale bouge : un point du plan va se retrouver dehors.' : null) ?? (foe ? `Ennemi signalé depuis que le plan est fait : ${this.reportFact(foe)}. Le plan doit en tenir compte.` : null),
    }[at];
    if (why) void this.makePlan(why);
  }

  private async makePlan(why: string): Promise<void> {
    const ctx = this.commander.situation();
    const { state } = ctx;
    const now = Date.now() + this.commander.clockSkew;
    if (!state) return;
    this.planAt = Date.now() + PLAN_GAP_MS / this.pace.haste;
    this.plannedAt = Date.now();
    this.replan = null;
    const placed = this.unitPlaces();
    const units = maneuverUnits(state, now).filter((u) => placed.has(u.id));
    if (!units.length) return;
    this.planning?.abort();
    const mine = new AbortController();
    this.planning = mine;
    const started = Date.now();
    const { callsign, nickname } = state.profile;
    const scenario = knownScenario(this.settings, now);
    /** Lu par les joueurs : un drapeau y porte son nom. */
    const spoken = (text: string) => withoutRefs(text).replace(/\bF\d{1,3}\b/g, (ref) => state.flags.find((f) => f.id === ctx.refs.idOf(ref))?.name ?? ref);
    const sentence = (text: string) => spoken(text).replace(/([^.!?])$/, '$1.');
    const turns = planTurns({
      me: callsign ?? nickname, persona: personaText(this.settings.persona, units.length), scenario, summary: ctx.summary,
      memory: recall(this.chronicle, [scenario, why], callsign ?? nickname), why, previous: this.plan && planText(this.plan),
      perks: hasPerks(state), units: units.map((u) => `${u.name}, ${menOf(state, u.id).filter((x) => x.status !== 'out').length} joueur(s)`), advice: [...employment(state, now), ...skyAdvice(state)],
    });
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const reply = await this.brain.ask(this.side, 0, turns, planSchema, mine.signal, { measured: false });
        if (mine.signal.aborted) return;
        const problems: string[] = [];
        /** Objectifs pris par une étape d'avant : ensuite, on les tient. */
        const taken = new Set<string>();
        const steps = reply.etapes.flatMap((e, rank): Step[] => {
          /** Fermé aujourd'hui, mais les étapes d'avant prennent peut-être ce qui y mène. */
          const later = (id: string | undefined) => {
            const f = state.flags.find((x) => x.id === id);
            return !!f && rank > 0 && /d'abord tenir/.test(flagIssue(state, f, now) ?? '');
          };
          const tasks = e.taches.flatMap((t): Task[] => {
            const unit = units.find((u) => plain(u.name) === plain(t.unite.replace(/^U\d+\s*/, '')) || ctx.refs.idOf(t.unite.trim()) === u.id);
            const ref = /^[KLPFZMS]\d+/.exec(t.lieu.trim())?.[0] ?? '';
            const at = ctx.places.get(ref);
            const id = ctx.refs.idOf(ref);
            const order = unit && at ? planAction({ type: 'order', unit: unit.name, text: spoken(t.tache), place: { ref: later(id) ? 'X0' : ref, bearingDeg: null, distanceM: null } }, { ...ctx, state, now, places: new Map([...ctx.places, ['X0', at]]) }) : null;
            const target = unit && id ? targetOf(state, id, unit.id, now) : null;
            const problem = !unit ? `unité inconnue ou indisponible : ${t.unite}` : !at ? `lieu inconnu : ${t.lieu}` : 'refused' in order! ? order.refused : unit && id && targetProblem(state, id, unit.id, now) && !later(id) ? targetProblem(state, id, unit.id, now) : !target && this.commander.reports.some((r) => r.hostile && r.p && distance(r.p, at) < STANDOFF_M) ? `${ref} est sur un ennemi` : null;
            if (problem) problems.push(problem);
            return problem ? [] : [{ unitId: unit!.id, unitName: unit!.name, text: spoken(t.tache), at: at!, where: state.flags.some((f) => f.id === id) ? `drapeau ${quote(state.flags.find((f) => f.id === id)!.name)}` : (ctx.ground?.landmark(at!) ?? null), arrivedAt: null, target: id && taken.has(id) ? null : (target ?? (id && state.flags.some((f) => f.id === id && f.ownerTeamId !== state.profile.team?.id) ? { kind: 'flag', id } : null)), flagId: state.flags.some((f) => f.id === id) ? id : null }];
          }).filter((t, i, all) => all.findIndex((x) => x.unitId === t.unitId) === i);
          for (const t of tasks) if (t.target) taken.add(t.target.id);
          const idle = units.filter((u) => !e.taches.some((t) => plain(t.unite).includes(plain(u.name).trim())));
          if (idle.length) problems.push(`étape « ${e.but.trim()} » : ${idle.map((u) => u.name).join(' et ')} sans tâche`);
          return tasks.length ? [{ goal: sentence(e.but), tasks, holdMs: Math.min(15, Math.max(1, e.minutes)) * 60_000, startedAt: null, orders: [], doneAt: null, perk: this.planPerk(e.perk, rank, ctx.refs, ctx.places, problems) }] : [];
        });
        if (problems.length && attempt === 1) {
          turns.push({ role: 'user', content: `Votre plan : ${JSON.stringify(reply)}\nRefusé : ${[...new Set(problems)].join(' ; ')}. Corrigez ces points et redonnez le plan entier.` });
          continue;
        }
        if (!steps.length) return this.log('refused', `Plan refusé : ${[...new Set(problems)].join(' ; ')}`);
        const plan: MissionPlan = { objective: sentence(reply.objectif), steps, step: 0, madeAt: Date.now() + this.commander.clockSkew };
        this.log('decided', `Plan de mission en ${steps.length} étape${steps.length > 1 ? 's' : ''} (${seconds(started)}) : ${plan.objective} Choix : ${reply.reflexion.choix}`);
        for (const o of reply.reflexion.options) this.log('decided', `Option pesée : ${o}`);
        this.record(`Nouveau plan : ${plan.objective}`);
        this.keepPlan(plan);
        return;
      }
    } catch (err) {
      if (mine.signal.aborted) return;
      if (!(err instanceof BrainError)) console.error(err);
      this.log('error', 'Plan de mission non préparé : nouvel essai plus tard.');
    } finally {
      if (this.planning === mine) this.planning = null;
    }
  }

  /** Perk voulu par une étape. Seul celui de la première doit être prêt tout de suite. */
  private planPerk(want: PlanReply['etapes'][number]['perk'], rank: number, refs: Refs, places: ReadonlyMap<string, LonLat>, problems: string[]): Step['perk'] {
    const { state } = this.commander.situation();
    if (!want || !state || !hasPerks(state)) return null;
    const ref = /^[KLPFZMS]\d+/.exec(want.lieu.trim())?.[0] ?? '';
    const at = places.get(ref) ?? null;
    const problem = rank === 0 ? perkProblem(state, want.perk, Date.now() + this.commander.clockSkew) : null;
    if (problem || (!at && want.perk !== 'satellite')) {
      problems.push(`perk ${want.perk} : ${problem ?? `lieu inconnu : ${want.lieu}`}`);
      return null;
    }
    return { id: want.perk, at, flagId: ref.startsWith('F') ? (refs.idOf(ref) ?? null) : null };
  }

  /** Lance l'étape en cours : repères et axes sur la carte, un ordre par unité, puis une phrase à l'équipe. */
  private async startStep(plan: MissionPlan): Promise<void> {
    const step = plan.steps[plan.step]!;
    const n = plan.step + 1;
    const ctx = this.commander.situation();
    const { state } = ctx;
    if (!state) return;
    const now = Date.now() + this.commander.clockSkew;
    step.startedAt = now;
    const from = this.unitPlaces();
    const act = (a: Action, points: readonly LonLat[]) => planAction(a, { ...ctx, state, now, places: new Map([...ctx.places, ...points.map((p, i) => [`X${i}`, p] as const)]) });
    /** Pris entre-temps : on ne le fait pas scanner, et on n'éclaire pas ce qu'on tient. */
    const ours = (id: string | null | undefined) => !!id && state.flags.some((f) => f.id === id && f.ownerTeamId === state.profile.team?.id);
    const orders = step.tasks.flatMap((t) => {
      // Les règles ont pu changer depuis le plan : la façon de prendre l'objectif est relue maintenant.
      const goal = t.target && targetOf(state, t.target.id, t.unitId, now);
      const text = `${t.where ? `Votre point : ${t.where}. ` : ''}${ours(t.flagId) && SCANS.test(plain(t.text)) ? 'Ce drapeau est à nous : tenez-le, un homme au moins tout près.' : t.text}${goal ? ` ${howTo(state, goal)}` : ''}`;
      const done = act({ type: 'order', unit: t.unitName, text: isRecon(t.text) ? asksReport(text) : text, place: { ref: 'X0', bearingDeg: null, distanceM: null } }, [t.at]);
      if ('refused' in done) {
        this.log('refused', `Étape ${n}, ${t.unitName} : ${done.refused}`);
        return [];
      }
      if (isRecon(t.text)) this.recon.set(done.plan.id, { what: 'ce que vous avez demandé', target: null, goal: t.at, unitName: t.unitName });
      return [done.plan];
    });
    // Notés avant l'envoi : ses propres ordres ne doivent pas passer pour ceux d'un autre.
    step.orders = orders.map((o) => o.id);
    this.keepPlan(plan);
    this.place([
      ...step.tasks.map((t) => ({ at: t.at, icon: 'waypoint-point' as const, label: `${STEP}${n} : ${t.unitName}`, to: ctx.refs.of('U', t.unitId) })),
      ...plan.steps.slice(n, n + 2).map((s, i) => ({ at: s.tasks[0]!.at, icon: 'waypoint-point' as const, label: `${STEP}${n + 1 + i} (à venir)`, to: null })),
    ], (l) => l.startsWith(STEP));
    const { perk } = step;
    if (perk && (FLAG_PERKS.includes(perk.id) || !ours(perk.flagId))) {
      const launch = act({ type: 'perk', perk: perk.id, place: perk.flagId ? { ref: ctx.refs.of('F', perk.flagId), bearingDeg: null, distanceM: null } : perk.at && { ref: 'X0', bearingDeg: null, distanceM: null } }, perk.at ? [perk.at] : []);
      if ('plan' in launch) await this.execute(launch.plan);
      else this.log('refused', `Étape ${n}, perk : ${launch.refused}`);
    }
    const foes = this.commander.reports.filter((r) => r.p && r.what !== 'Piège').map((r) => r.p!);
    for (const t of step.tasks) {
      const a = from.get(t.unitId);
      if (!a || distance(a, t.at) < SAME_REPORT_M) continue;
      const points = ctx.ground?.route(a, t.at, foes)?.points ?? [a, t.at];
      const axis = act(shape('arrow', points, `${STEP}${n} : axe ${t.unitName}`, 'friend', ctx.refs.of('U', t.unitId)).action, points);
      if ('plan' in axis) await this.execute(axis.plan);
      else this.log('refused', `Axe ${t.unitName} : ${axis.refused}`);
    }
    for (const o of orders) await this.execute(o);
    const say = act({ type: 'say', channel: 'team', to: null, text: `${n === 1 ? `Plan : ${plan.objective} ` : ''}Étape ${n} sur ${plan.steps.length} : ${step.goal} Vos points sont sur la carte.` }, []);
    if ('plan' in say) await this.execute(say.plan);
    else this.log('refused', `Annonce de l'étape : ${say.refused}`);
  }

  /** Note un fait dans la mémoire de l'événement. `key` : le même, répété, n'est noté qu'une fois en 3 min. */
  private record(text: string, key?: string): void {
    const { state } = this.commander;
    if (!state || this.mode === 'mute') return;
    if (key) {
      if (Date.now() - (this.recorded.get(key) ?? 0) < EVENT_REPEAT_MS) return;
      this.recorded.set(key, Date.now());
    }
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.chronicle = addFact(s.chronicle ?? EMPTY, text, Date.now() + this.commander.clockSkew);
    });
    this.onChange();
  }

  private reportFact(r: Report): string {
    const by = r.p && this.commander.situation().ground?.landmark(r.p);
    return `${r.by} signale : ${r.what.toLowerCase()}${r.distanceM === null ? '' : `, à ${Math.round(r.distanceM)} m`}${r.bearingDeg === null ? '' : `, azimut ${Math.round(r.bearingDeg)}`}${by ? ` (${by})` : ''}${r.hostile ? '' : ', à vérifier'}`;
  }

  /** Photographie régulière de l'équipe, puis résumé de fond : les réponses aux joueurs passent toujours avant. */
  private keepChronicle(state: CampState, units: UnitPlaces): void {
    const { haste } = this.pace;
    if ((Date.now() - this.pointAt) * haste >= DIGEST_MS) {
      this.pointAt = Date.now();
      const { ground } = this.commander.situation();
      const point = situationFact(sitrep(state, units), state.profile.team?.id ?? null, (p) => (p && ground?.landmark(p)) ?? null);
      if (point !== this.lastPoint) this.record(point);
      this.lastPoint = point;
    }
    // Sans attendre un moment libre : en plein combat, il ne viendrait pas. La file fait passer les réponses d'abord.
    if (!this.digesting && digestDue(this.chronicle, (Date.now() - this.digestAt) * haste)) void this.digest(state);
  }

  private async digest(state: CampState): Promise<void> {
    const mine = new AbortController();
    this.digesting = mine;
    this.digestAt = Date.now();
    const { chronicle } = this;
    const { callsign, nickname, team } = state.profile;
    const turns = digestTurns(chronicle, callsign ?? nickname, team?.name ?? '');
    try {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const { summary } = await this.brain.ask(this.side, -1, turns, digestSchema, mine.signal);
        // Partie ou équipe changée pendant ce temps : ce résumé n'est plus à personne.
        if (mine.signal.aborted) return;
        const problem = digestProblem(chronicle, summary);
        if (!problem) {
          this.store.update((d) => {
            const c = d.sessions[this.side]?.chronicle;
            if (c) d.sessions[this.side]!.chronicle = { ...c, summary: summary.trim(), until: chronicle.facts.at(-1)!.at };
          });
          return this.log('decided', 'Mémoire de l\'événement résumée.');
        }
        turns.push({ role: 'user', content: `Résumé refusé : ${problem}. Recommencez.` });
      }
      this.log('refused', 'Résumé de la mémoire refusé deux fois : les faits sont gardés, nouvel essai plus tard.');
    } catch (err) {
      if (mine.signal.aborted) return;
      if (!(err instanceof BrainError)) console.error(err);
      this.log('error', 'Mémoire de l\'événement non résumée : les faits sont gardés, nouvel essai plus tard.');
    } finally {
      if (this.digesting === mine) this.digesting = null;
    }
  }

  /** Message d'une unité envoyée voir quelque chose : il est entendu sans appeler le commandant. */
  private answer(m: Message): Answer | null {
    const { state } = this.commander;
    const mission = this.ready && state ? missionOf(this.missions, state, m.senderMembershipId) : null;
    if (!mission) return null;
    const now = Date.now() + this.commander.clockSkew;
    const answer = readAnswer(m.body);
    mission.heardAt = now;
    if (answer === 'arrived') mission.arrivedAt ??= now;
    // Il a parlé : plus de relance, mais la suite de la conversation est encore entendue.
    if (answer === 'report') mission.nudges = MAX_NUDGES + 1;
    this.followUps = this.followUps.filter((f) => f.mission !== mission);
    if (answer !== 'ack' && answer !== 'wait') this.answers.set(m.id, { mission, answer });
    return answer;
  }

  /** Demande le compte rendu à l'arrivée, relance, puis laisse tomber. */
  private followMissions(state: CampState, now: number): void {
    const { haste } = this.pace;
    this.missions = this.missions.filter((m) => (now - m.sentAt) * haste < MISSION_MS && !(m.nudges > MAX_NUDGES && (now - m.heardAt) * haste > TALK_MS) && !replaced(m, state.orders));
    for (const mission of this.missions) {
      const why = nudge(mission, isThere(mission, state), now, haste);
      if (!why) continue;
      mission.heardAt = now;
      mission.nudges++;
      if (why === 'lost') {
        this.log('decided', `${mission.unitName} n'a pas rendu compte après ${MAX_NUDGES} relances : le commandant cesse de relancer.`);
        this.record(`${mission.unitName}, envoyé voir ${mission.what}, n'a jamais rendu compte.`);
        continue;
      }
      if (why === 'arrived') mission.arrivedAt = now;
      this.log('received', `Suivi : ${mission.unitName}, ${why === 'arrived' ? 'arrivé sur place' : why === 'waiting' ? 'sur place, toujours sans compte rendu' : 'pas encore sur place'}`);
      this.followUps.push({ mission, why });
      this.schedule(this.pace.groupMs);
    }
  }

  /** Matériel de nuit d'une unité : retenu, et la réponse à sa question passe sans tri. */
  private hearGear(m: Message): { reply: string | null } | null {
    const { state } = this.commander;
    const asked = Date.now() - this.gearAskedAt < GEAR_ANSWER_MS;
    const unit = this.unitOfMember(m.senderMembershipId);
    const gear = unit && readGear(m.body, asked);
    if (!state || !unit || !gear) return null;
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.night = { ...s.night, [unit.id]: { gear, text: m.body.slice(0, 200) } };
    });
    this.record(`${m.senderName}, matériel de nuit de ${unit.name} : ${quote(m.body)}`);
    return { reply: asked && !m.body.includes('?') ? gearReply(m.senderName, unit.name, gear, m.body) : null };
  }

  private saveSquad(unitId: string, patch: Partial<Squad>): void {
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.squads = { ...s.squads, [unitId]: { askedAt: 0, asks: 0, ...s.squads?.[unitId], ...patch } };
    });
  }

  /**
   * Au début, puis à chaque nouvelle squad : son vrai effectif, demandé à son chef. MapLink ne laisse écrire que dans le
   * canal de sa propre unité : la demande passe donc en privé. Un rappel, puis on n'insiste pas.
   */
  private async askSquads(): Promise<void> {
    const { state, ...ctx } = this.commander.situation();
    if (!state) return;
    const now = Date.now();
    for (const u of state.live?.units ?? []) {
      const men = menOf(state, u.id).filter((x) => x.unitId === u.id && x.status !== 'out');
      if (!men.length || ownerText(state, u.id)) {
        this.formed.delete(u.id);
        continue;
      }
      if (!this.formed.has(u.id)) this.formed.set(u.id, now);
      if (now - this.formed.get(u.id)! < (this.pace.squadMs ?? 20_000)) continue;
      const q = state.squads?.[u.id];
      if (q && (q.count !== undefined || q.asks > 1 || (now - q.askedAt) * this.pace.haste < SQUAD_REMIND_MS)) continue;
      const man = men.find((x) => x.membershipId === u.leaderMembershipId) ?? men.find((x) => x.online) ?? men[0]!;
      this.saveSquad(u.id, { askedAt: now, asks: (q?.asks ?? 0) + 1 });
      const said = planAction({ type: 'say', channel: 'dm', to: nameOf(man), text: askSquad(nameOf(man), u.name, !!q) }, { ...ctx, state });
      // Texte du code, sans décision de jeu : pas de clic à attendre.
      if ('plan' in said) await this.send(said.plan);
      else this.log('refused', `Rapport de ${u.name} : ${said.refused}`);
    }
  }

  /** Note l'effectif qu'un joueur donne pour sa squad. Vrai : le message ne disait que cela, le code a répondu. */
  private hearSquad(m: Message): boolean {
    const { state } = this.commander;
    const unit = this.unitOfMember(m.senderMembershipId);
    if (!state || !unit) return false;
    const q = this.store.data.sessions[this.side]?.squads?.[unit.id];
    const asked = !!q && q.count === undefined && Date.now() - q.askedAt < SQUAD_ANSWER_MS;
    const count = readCount(m.body, asked);
    const mixed = m.body.includes('?') || this.kindsOf(m).some((k) => k !== 'ammo') || isCommand(m.body);
    if (count === null) {
      // Il répond, mais sans le nombre : l'IA le lui redemande.
      if (asked && m.channel === 'dm' && !mixed) this.sequels.set(m.id, `Vous attendiez de ${m.senderName} l'effectif total de ${unit.name}, avec ceux qui n'ont pas l'application : s'il ne le donne pas, redemandez-le en une phrase.`);
      return false;
    }
    this.saveSquad(unit.id, { count, text: m.body.slice(0, 200), by: m.senderName });
    this.record(`Effectif de ${unit.name}, par ${m.senderName} : ${quote(m.body)}`, `squad:${unit.id}`);
    if (mixed || !(asked || m.channel === 'dm') || !this.ready) return false;
    this.hearGear(m);
    this.log('received', `${m.senderName} : ${m.body}`);
    this.reply(m, `${m.senderName}, bien reçu : ${unit.name}, ${count} en tout. Prévenez-moi si l'effectif change.`);
    return true;
  }

  /** Nuit qui tombe, orage, froid… : dit une fois à l'équipe, en un seul message, sans attendre l'IA. */
  private async announce(): Promise<void> {
    const { state, ...ctx } = this.commander.situation();
    if (!state || !this.commander.weather?.tried) return;
    const list = bulletins(state).filter((b) => Date.now() - (this.announced.get(b.key) ?? 0) > BULLETIN_REPEAT_MS);
    if (!list.length) return;
    for (const b of list) this.announced.set(b.key, Date.now());
    const said = planAction({ type: 'say', channel: 'team', to: null, text: `À tous. ${list.map((b) => b.text).join(' ')}`.slice(0, 500) }, { ...ctx, state });
    // Texte du code, sans décision de jeu : pas de clic à attendre.
    if ('plan' in said) await this.send(said.plan);
    else this.log('refused', `Annonce météo : ${said.refused}`);
    for (const b of list) if (b.orga) await this.post('orga', b.orga, null);
  }

  /** Garde un signalement, et marque son point sur la carte. */
  private note(m: Message): Report | null {
    const now = Date.now() + this.commander.clockSkew;
    const { state, reports } = this.commander;
    const report = readReport(m, state?.live?.members.find((x) => x.membershipId === m.senderMembershipId), reports, now);
    if (!report) {
      // « Il porte un holster », « ils sont deux » : rien de nouveau à situer, mais le symbole se précise.
      const spotted = reports.filter((r) => r.byId === m.senderMembershipId && r.p && r.what !== 'Piège' && now - r.at < 10 * 60_000).at(-1);
      if (spotted && !/\?\s*$/.test(m.body) && symbolOf(m.body)) {
        spotted.text = `${spotted.text ?? ''}. ${m.body}`;
        this.mark(spotted, now);
      }
      return null;
    }
    // Le même joueur précise ou répète : le dernier remplace le précédent.
    // Un groupe qui se sépare : il en reste un de moins au point de départ.
    const left = reports.filter((r) => r.byId === report.byId && r.p && r.what !== 'Piège').at(-1);
    if (left && report.p && /^Une personne/.test(report.text ?? '') && (countOf(left.text ?? '') ?? 0) > 1) {
      left.text = `${left.text}. ${countOf(left.text!)! - 1} personne`;
      this.mark(left, now);
    }
    const same = (r: Report) => r.byId === report.byId && r.what === report.what && (!r.p || !report.p || distance(r.p, report.p) < SAME_REPORT_M);
    this.commander.reports = [...reports.filter((r) => now - r.at < this.settings.contactMinutes * 60_000 && !same(r)), report].slice(-MAX_REPORTS);
    if (report.hostile) {
      // Un doute (« possiblement civil ») levé par celui qui l'avait ne retient plus le tir.
      this.open = this.open.filter((o) => !((o.kind === 'civil' || o.kind === 'fire') && o.c.m.senderMembershipId === m.senderMembershipId && /\b(?:possibl\w*|peut etre|probablement|je crois|on dirait)\b/.test(plain(o.c.m.body))));
      // « Passez les marqueurs en hostiles » : tous ceux qu'il a signalés, pas seulement le dernier.
      if (/\b(?:marqueurs|les deux|tous)\b/.test(plain(m.body))) {
        for (const r of this.commander.reports.filter((x) => x !== report && x.byId === report.byId && x.p && x.what !== 'Piège')) {
          r.hostile = true;
          this.mark(r, now);
        }
      }
    }
    this.mark(report, now);
    return report;
  }

  /** Les contacts en cours, tels qu'on les donne à l'IA : numérotés, situés depuis `from`. */
  private contacts(from: LonLat | null): Known[] {
    return this.commander.reports.filter((r) => r.p && r.what !== 'Piège').slice(-MAX_KNOWN).map((r) => ({
      r,
      text: `${symbolFor(r)?.label ?? r.what}${symbolFor(r)?.armed ? ' armé' : ''}${r.hostile ? ' ennemi' : ' à identifier'}${r.count ? `, ${r.count}` : ''}${from ? `, ${Math.round(distance(from, r.p!) / 10) * 10} m au ${Math.round(bearing(from, r.p!)) % 360}° de ${r.by}` : ''}`,
    }));
  }

  /**
   * La fiche remplie par l'IA complète ce que les mots ont compris : un contact qu'ils ont manqué, une précision, un départ.
   * Le code vérifie chaque case avant de toucher à la carte.
   */
  private async readSheet(m: Message): Promise<void> {
    const sender = this.commander.state?.live?.members.find((x) => x.membershipId === m.senderMembershipId);
    if (!sender || !m.senderMembershipId || !this.ready) return;
    const now = () => Date.now() + this.commander.clockSkew;
    const from = this.positionOf(m.senderMembershipId, now());
    const known = this.contacts(from);
    const s = checked(await this.brain.ask(this.side, 1, sheetTurns(m.body, known), sheetSchema, new AbortController().signal, { temperature: 0, measured: false }), m.body, known.length);
    if (!s.contact || !this.ready || this.silence()) return;
    const state = this.commander.state!;
    const reports = this.commander.reports;
    const read = reports.find((r) => r.id === m.id);
    const old = s.numero === null ? undefined : reports.find((r) => r.id === known[s.numero! - 1]!.r.id);
    const me = state.profile.membershipId;
    const unmark = (at: LonLat) => {
      const ctx = this.commander.situation();
      for (const o of state.objects.filter((o) => o.ownerMembershipId === me && o.kind === 'marker' && o.style.affiliation !== 'friend' && distance(middle(o.geometry), at) < SAME_REPORT_M)) {
        const plan = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, { ...ctx, state: ctx.state! });
        if ('plan' in plan) void this.execute(plan.plan);
      }
    };
    if (s.statut !== 'present') {
      if (!old?.p) return;
      unmark(old.p);
      this.commander.reports = reports.filter((r) => r !== old);
      return;
    }
    let target = read ?? old;
    if (!read && from && s.distanceM !== null && s.azimut !== null) {
      const base = s.depuis === 'contact' && old?.p ? old.p : from;
      const p = destination(base, s.azimut, s.distanceM);
      // Le même contact vu ailleurs : sa marque le suit. Parti de lui : un nouveau, l'ancien reste.
      if (old?.p && s.depuis === 'moi' && distance(old.p, p) >= SAME_REPORT_M) unmark(old.p);
      const moved: Report = { ...(s.depuis === 'moi' ? old : undefined), id: m.id, at: now(), what: old?.what ?? 'Présence', hostile: old?.hostile ?? false, by: sender.callsign || sender.nickname, byId: m.senderMembershipId, distanceM: distance(from, p), bearingDeg: bearing(from, p), p, text: m.body };
      this.commander.reports = [...reports.filter((r) => !(s.depuis === 'moi' && r === old)), moved].slice(-MAX_REPORTS);
      target = moved;
    }
    if (!target?.p) return;
    if (s.hostile) target.hostile = true;
    if (s.arme !== null) target.armed = s.arme || target.armed;
    // Ce que les mots ont lu et découpé (un groupe qui se sépare) garde son compte.
    if (s.nombre !== null && s.depuis === 'moi' && (!read || (!old && countOf(m.body) === null))) target.count = s.nombre;
    if (!target.nature || ['lumiere', 'bruit', 'autre', 'vehicule'].includes(target.nature)) target.nature = s.nature;
    this.mark(target, now());
  }

  /** Marque un signalement avec le symbole APP-6 qui lui va, et remplace la marque moins précise posée avant. */
  private mark(report: Report, now: number): void {
    const { state } = this.commander;
    const { p } = report;
    if (!p || !state || this.silence() || this.held()) return;
    const me = state.profile.membershipId;
    const near = state.objects.filter((o) => o.kind === 'marker' && o.style.affiliation !== 'friend' && distance(middle(o.geometry), p) < SAME_REPORT_M);
    const own = near.filter((o) => o.ownerMembershipId === me);
    // Un joueur l'a déjà marqué : on n'ajoute rien.
    if (near.some((o) => o.ownerMembershipId !== me && (!report.hostile || o.style.affiliation === 'hostile') && now - Date.parse(o.updatedAt) < this.settings.contactMinutes * 60_000)) return;
    const symbol = report.what === 'Piège' ? null : symbolFor(report);
    const points = ['contact-point', 'interest-point'];
    // Jamais de recul : ni d'ennemi vers inconnu, ni d'un symbole d'unité vers un simple point.
    const hostile = report.hostile || own.some((o) => o.style.affiliation === 'hostile');
    if (!symbol && own.some((o) => !points.includes(o.style.iconKey ?? ''))) return;
    const icon = symbol?.icon ?? (hostile ? 'contact-point' : 'interest-point');
    const affiliation = hostile ? 'hostile' : 'unknown';
    const count = symbol ? (report.count ?? countOf(report.text ?? '')) : null;
    const label = symbol
      ? `${count && count > 1 ? `${count} × ` : ''}${symbol.label}${symbol.armed ? ' armé' : ''}${hostile ? ' : hostile' : ' à identifier'}`
      : report.what === 'Piège' ? 'Piège signalé' : report.what === 'Contact' ? 'Contact signalé' : hostile ? `${report.what} : hostile signalé` : `${report.what} à vérifier`;
    if (own.some((o) => o.style.iconKey === icon && o.style.affiliation === affiliation && o.label === label)) return;
    const ctx = this.commander.situation();
    const full = { ...ctx, state: ctx.state! };
    const plan = planAction({
      type: 'addMarker', icon, affiliation, label,
      comment: report.what === 'Piège' ? `Signalé par ${report.by}. Ne pas approcher.` : `Signalé par ${report.by} : ${Math.round(report.distanceM!)} m, azimut ${Math.round(report.bearingDeg!)}°`, place: { ref: ctx.refs.of('S', report.id), bearingDeg: null, distanceM: null }, to: null,
    }, full);
    if (!('plan' in plan)) return this.log('refused', `Marqueur du signalement de ${report.by} : ${plan.refused}`);
    void this.execute(plan.plan);
    for (const o of own) {
      const old = planAction({ type: 'removeMarker', ref: ctx.refs.of('M', o.id) }, full);
      if ('plan' in old) void this.execute(old.plan);
    }
  }

  /** Le même signalement répété n'appelle qu'une réponse. */
  private fresh(r: Report): boolean {
    const key = `report:${r.byId}:${r.what}:${r.distanceM}:${r.bearingDeg}`;
    const seen = Date.now() - (this.known.get(key) ?? 0) < EVENT_REPEAT_MS;
    this.known.set(key, Date.now());
    return !seen;
  }

  /** Position récente d'un joueur. */
  private positionOf(id: string | null, now: number): LonLat | null {
    const p = this.commander.state?.live?.members.find((x) => x.membershipId === id)?.position;
    return p && now - Date.parse(p.recordedAt) < OLD_QUESTION_MS ? [p.lon, p.lat] : null;
  }

  private unitOfMember(id: string | null) {
    const live = this.commander.state?.live;
    const unitId = live?.members.find((x) => x.membershipId === id)?.unitId;
    return live?.units.find((u) => u.id === unitId) ?? null;
  }

  /** Le tri a parlé : sa réponse vaut mieux que les mots clés. */
  private kindsOf(m: Pick<Message, 'id' | 'body'>): Case['kinds'] {
    return this.triaged.get(m.id)?.kinds ?? kindsOf(m.body);
  }
  /** Situation reconnue, par le tri ou par ses mots : sa marche à suivre est connue. */
  private recognized(m: Pick<Message, 'id' | 'body'>): boolean {
    const t = this.triaged.get(m.id);
    return !!t?.card || !!t?.kinds.length || directed(this.kindsOf(m));
  }

  /** Demande à l'IA de quoi parlent les messages entendus, écarte ce qui ne la regarde pas, et prépare le tour. */
  private async sort(): Promise<void> {
    const { state } = this.commander;
    const list = this.heard.splice(0, MAX_SORTED);
    if (!state || !list.length || this.silence()) return;
    // Les anciens tris ne servent plus.
    for (const id of [...this.triaged.keys()].slice(0, -MAX_TRIAGED)) this.triaged.delete(id);
    const mine = new AbortController();
    this.thinking = mine;
    this.onChange();
    const now = Date.now() + this.commander.clockSkew;
    const before = state.messages.filter((x) => x.channel === 'team' && now - Date.parse(x.createdAt) < OLD_QUESTION_MS && !list.some((h) => h.m.id === x.id)).slice(-4);
    let tri: Array<{ n: number; lieu: string | null; id: string }> = [];
    try {
      ({ tri } = await this.brain.ask(this.side, 1, triageTurns(list, before), triageSchema, mine.signal, { temperature: 0, measured: false }));
    } catch (err) {
      if (!mine.signal.aborted && !(err instanceof BrainError)) console.error(err);
    }
    // Coupé, partie quittée ou urgence entre-temps : ces messages ne sont plus à traiter.
    if (mine.signal.aborted) return;
    this.thinking = null;
    for (const [i, { m, called, report }] of list.entries()) {
      const s = settled(tri, i + 1, m.body, called, state);
      if (s && 'real' in s) {
        if (s.real === 'urgence') void this.emergency(m);
        else void this.hazard(m, s.real);
        continue;
      }
      if (s && 'kinds' in s) this.triaged.set(m.id, { kinds: s.kinds });
      else if (s && 'card' in s) this.triaged.set(m.id, { kinds: [], card: { id: s.card, lieu: s.lieu } });
      this.follow(m, report);
      if (!called && !this.recognized(m) && !(!s && this.kindsOf(m).length)) {
        this.triaged.delete(m.id);
        // IA en panne : l'ancien chemin, par événement.
        const event = s ? null : chatEvent(m);
        if (event) this.notice(event);
        continue;
      }
      if (this.triaged.has(m.id)) this.record(`${m.senderName} écrit : ${quote(m.body)}`, `chat:${m.senderMembershipId}`);
      this.log('received', `${m.senderName} : ${m.body}`);
      this.messages.push(m);
    }
    this.onChange();
    if (this.heard.length) this.schedule(this.pace.groupMs);
  }

  /** Reconnaît une situation à traiter sans être appelé, et la suite de celles qui sont en cours. */
  private follow(m: Message, report: Report | null): Case['kinds'] {
    const now = Date.now();
    const { state } = this.commander;
    if (!state || !m.senderMembershipId || asksPast(m.body)) return [];
    const unit = this.unitOfMember(m.senderMembershipId);
    const kinds = this.kindsOf(m);
    const same = (o: Open) => o.c.m.senderMembershipId === m.senderMembershipId || (!!unit && o.c.unit?.id === unit.id);
    this.open = this.open.filter((o) => now - o.at < OPEN_MS);
    const lifted = this.open.filter((o) => (same(o) && clears(o.kind, m.body)) || (o.kind === 'lost' && !!unit && namedUnit(state, o.c.m.body, o.c.unit)?.id === unit.id));
    this.open = this.open.filter((o) => !lifted.includes(o));
    const talk = this.open.find((o) => o.c.m.senderMembershipId === m.senderMembershipId && now - o.at < TALK_MS);
    if (lifted.length) this.sequels.set(m.id, `${m.senderName} donne des nouvelles de ce qui était en attente (${lifted.map((o) => quote(o.c.m.body)).join(' ; ')}). Le doute est levé : répondez-lui et décidez de la suite.`);
    else if (talk && !kinds.length && !['ack', 'wait'].includes(readAnswer(m.body))) this.sequels.set(m.id, `${m.senderName} continue à propos de son message ${quote(talk.c.m.body)}. Tenez compte de sa réponse et dites-lui la suite.${talk.kind === 'fire' ? ' Tant qu\'il n\'a pas dit que ce sont des ennemis identifiés, pas de feu vert.' : ''}`);
    const c: Case = { m, kinds, unit, report, at: this.positionOf(m.senderMembershipId, now + this.commander.clockSkew) };
    const opened: Case['kinds'] = directed(kinds) ? kinds.filter((k) => k !== 'threat' && k !== 'request') : [];
    this.open = [...this.open.filter((o) => !(same(o) && opened.includes(o.kind))), ...opened.map((kind) => ({ kind, c, at: now }))];
    return kinds;
  }

  /** Marche à suivre des situations de ce tour, la plus grave d'abord. */
  private cases(messages: readonly Message[], now: number): Array<{ c: Case; h: Handling }> {
    const { state, refs, places, terrain, ground } = this.commander.situation();
    if (!state) return [];
    const list = messages.flatMap((m): Case[] => {
      const kinds = m.channel === 'orga' || !m.senderMembershipId || asksPast(m.body) ? [] : this.kindsOf(m);
      const card = this.triaged.get(m.id)?.card;
      const unit = this.unitOfMember(m.senderMembershipId);
      return card || directed(kinds) || (kinds.includes('threat') && !asksDrawing(m.body) && (this.triaged.has(m.id) || namedUnit(state, m.body, unit))) ? [{ m, kinds, ...(card && { card }), unit, report: this.commander.reports.find((r) => r.id === m.id) ?? null, at: this.positionOf(m.senderMembershipId, now) }] : [];
    }).sort((a, b) => urgency(a, state) - urgency(b, state));
    const taken = new Set(list.flatMap((c) => c.unit?.id ?? []));
    const run = (c: Case, e: Env): Handling => {
      if (!c.card) return handle(c, e);
      const h = handleCard(c.card.id, c.card.lieu, c, e, around(c, e));
      // Le briefing donne la réponse : exiger « demandez à l'orga » ou « qui a un indice ? » la ferait refuser.
      const known = c.card.id === 'regle' || c.card.id === 'enigme' ? reminders(knownScenario(this.settings, Date.now()), [c.m.body], state.profile.callsign ?? state.profile.nickname) : [];
      return known.length ? { ...h, need: null, text: `VOTRE BRIEFING EN PARLE : ${known.join(' ')} Si la réponse y est, donnez-la d'abord, telle quelle, et n'ajoutez aucune règle. Sinon, suivez ce qui suit.\n${h.text}` } : h;
    };
    return list.map((c) => ({ c, h: run(c, {
      s: state, now, taken,
      mark: (id) => refs.of('M', id),
      ref: (u) => (places.has(refs.of('U', u.id)) ? refs.of('U', u.id) : null),
      landmark: (p) => ground?.landmark(p) ?? null,
      rally: (p) => {
        const spot = (ground?.positions ?? []).filter((x) => x.kind === 'regroupement').map((x) => ({ x, d: distance(x.at, p) })).filter((x) => x.d < RALLY_M).sort((a, b) => a.d - b.d)[0]?.x;
        const ref = spot && refs.of('P', spot.id);
        return ref && terrain.positions.some((x) => x.ref === ref) ? { ref, name: ground?.landmark(spot.at) ?? 'le couvert marqué sur la carte' } : null;
      },
    }) }));
  }

  /** Un ordre donné dans ce tour contredit-il la marche à suivre d'une situation ? */
  private offPlan(plan: Plan, action: Action, cases: ReadonlyArray<{ c: Case; h: Handling }>, places: ReadonlyMap<string, LonLat>): string | null {
    if (action.type === 'addDrawing' && action.shape === 'arrow' && cases.length && cases.every((x) => x.h.orders !== 'free' && x.c.card && x.c.card.id !== 'embuscade')) return 'cette situation n\'a pas d\'axe d\'attaque';
    if (action.type !== 'order') return null;
    const to = plan.points[0] ?? null;
    const must = cases.flatMap((x) => x.h.must).find((m) => m.unit.id === unitOf(plan));
    if (!must && cases.every((x) => x.h.orders === 'none')) return 'cette situation n\'appelle pas d\'ordre à cette unité : répondez, c\'est tout';
    if (!must && to && cases.length > 1 && cases.some((x) => x.c.unit?.id === unitOf(plan))) return 'cette unité signale elle-même une situation en cours : elle reste sur la sienne';
    if (!must && cases.some((x) => x.h.orders === 'free')) return null;
    if (!must) return to && !cases.some((x) => x.c.kinds.includes('threat') || x.c.kinds.includes('casualty') || x.c.kinds.includes('sniper')) ? 'cette unité n\'a pas à bouger pour cela' : null;
    if (must.at) return 'le code donne déjà cet ordre, avec le bon endroit';
    if (must.need && !must.need.test(plain(action.text))) return `cet ordre doit dire : ${must.text}`;
    if (must.ref === undefined || !to) return must.ref && !to ? `donnez-lui le lieu : ${must.ref}` : null;
    if (must.ref === null) return `${must.unit.name} reste sur place : "place" vaut null`;
    const goal = places.get(must.ref);
    return goal && distance(goal, to) > SAME_AREA_M ? `ce n'est pas le bon endroit : "place" vaut ${must.ref}` : null;
  }

  /** Message du salon Discord de ce camp. Un inconnu y informe ; seul le rôle choisi par l'orga y donne des directives. */
  hear(m: DiscordMessage): void {
    if (m.channelId !== this.channelId || this.seen.has(m.id)) return;
    this.seen.add(m.id);
    if (isEmergency(m.text, emergencyWords(this.store.data))) {
      void this.discordEmergency(m);
      return;
    }
    const { listen, roleId } = this.settings.discord;
    if (this.mode === 'mute' || (listen === 'mention' && !m.mentioned)) return;
    const profile = this.commander.state!.profile;
    this.room = [...this.room, `${quote(m.author)} : ${quote(m.text)}`].slice(-MAX_ROOM);
    if (!m.mentioned && !m.text.includes('?') && !calls(m.text, profile.callsign ?? profile.nickname)) return;
    this.log('received', `Discord, ${m.author} : ${m.text}`);
    const silence = this.silence();
    if (silence) return this.log('refused', `Pas de réponse : ${silence}`);
    if (roleId !== '' && m.roles.includes(roleId)) this.record(`Directive reçue sur Discord de ${quote(m.author)} : ${quote(m.text)}`);
    this.discordAsked.push({ author: m.author, text: m.text, leader: roleId !== '' && m.roles.includes(roleId) });
    this.schedule(this.pace.groupMs);
  }

  private async discordEmergency(m: DiscordMessage): Promise<void> {
    const alert = this.alert(`${m.author} (Discord)`, m.text, null);
    const key = `discord:${m.authorId}`;
    if (Date.now() - (this.warned.get(key) ?? 0) < EMERGENCY_REPEAT_MS) return;
    this.warned.set(key, Date.now());
    const callsign = this.commander.state!.profile.callsign ?? this.commander.state!.profile.nickname;
    const [replied, warned] = await Promise.all([
      this.retry(() => this.discord?.send(m.channelId, `${callsign} : ${EMERGENCY_REPLY}`, nonceOf(randomUUID())) ?? Promise.resolve('refused' as const)),
      this.post('orga', `ALERTE : un message du salon Discord de l'équipe signale peut-être une urgence réelle ou un arrêt de jeu. Voyez ce salon tout de suite.`, null),
    ]);
    this.log(replied ? 'sent' : 'error', replied ? `[urgence, Discord] ${EMERGENCY_REPLY}` : 'Consigne d\'urgence non envoyée sur Discord.');
    alert.warned = warned;
    this.onChange();
  }

  private async retry(send: () => Promise<string>): Promise<boolean> {
    for (let i = 1; i <= 4; i++) {
      const r = await send();
      if (r !== 'offline') return r === 'sent';
      await new Promise((ok) => setTimeout(ok, this.pace.retryMs * i));
    }
    return false;
  }

  /** Danger réel sans blessé (feu, orage, passant, lunettes retirées, plancher qui cède) : le code parle, prévient l'orga et marque l'endroit. */
  private async hazard(m: Message, id: HazardId): Promise<void> {
    const h = HAZARDS[id];
    const key = `danger:${id}:${this.unitOfMember(m.senderMembershipId)?.id ?? m.senderMembershipId}`;
    if (Date.now() - (this.warned.get(key) ?? 0) < EVENT_REPEAT_MS) return;
    this.warned.set(key, Date.now());
    const alert = h.stop ? this.alert(m.senderName, m.body, m.createdAt) : null;
    if (!alert) this.log('alert', `${m.senderName} : ${m.body}`);
    this.record(`Danger réel signalé par ${m.senderName} : ${h.label.toLowerCase()}`);
    const [said, warned] = await Promise.all([
      this.post('team', h.say.replaceAll('de {qui}', of(m.senderName)).replaceAll('{qui}', m.senderName), null),
      this.post('orga', `ALERTE : ${m.senderName} signale un danger réel (${h.label.toLowerCase()}). Contactez ce joueur tout de suite.`, null),
      this.markReal(m, h.label, h.radiusM),
    ]);
    if (!said) this.log('error', 'Consigne de danger non envoyée à l\'équipe.');
    if (alert) alert.warned = warned;
    this.onChange();
  }

  /** Marque l'endroit d'un danger ou d'une urgence, sans attendre de clic : les secours et l'orga le cherchent sur la carte. */
  private async markReal(m: Message, label: string, radiusM: number): Promise<void> {
    const p = this.positionOf(m.senderMembershipId, Date.now() + this.commander.clockSkew);
    const ctx = this.commander.situation();
    if (!p || !ctx.state) return;
    const place = { ref: 'X0', bearingDeg: null, distanceM: null };
    const all: Action[] = [
      { type: 'addMarker', icon: 'interest-point', affiliation: 'hostile', label, comment: `Danger réel, hors jeu. Signalé par ${m.senderName}.`, place, to: null },
      ...(radiusM ? [{ type: 'addDrawing' as const, shape: 'circle' as const, places: [place], radiusM, label: `${label} : ne pas approcher`, affiliation: 'hostile' as const, to: null }] : []),
    ];
    for (const a of all) {
      const done = planAction(a, { ...ctx, state: ctx.state, places: new Map([...ctx.places, ['X0', p]]) });
      if ('plan' in done) await this.send(done.plan);
      else this.log('refused', `${describe(a)} : ${done.refused}`);
    }
  }

  /** L'IA n'est pas appelée : texte fixe, orga prévenu, alerte à l'écran. Vaut dans tous les modes, même en pause. */
  private async emergency(m: Message): Promise<void> {
    const alert = this.alert(m.senderName, m.body, m.createdAt);
    // Message de l'orga : il est déjà au courant.
    if (!m.senderMembershipId) return;
    const last = this.warned.get(m.senderMembershipId) ?? 0;
    if (Date.now() - last < EMERGENCY_REPEAT_MS) return;
    this.warned.set(m.senderMembershipId, Date.now());
    const dm = m.channel === 'dm';
    const reply = this.post(m.channel === 'command' || m.channel === 'orga' || dm ? m.channel : 'team', EMERGENCY_REPLY, dm ? m.senderMembershipId : null);
    // Toute l'équipe lit ce canal : aucun détail médical, l'orga demandera.
    const warn = this.post('orga', `ALERTE : ${m.senderName} signale peut-être une urgence réelle ou un arrêt de jeu. Contactez ce joueur tout de suite.`, null);
    const open = m.channel === 'team' || m.channel === 'command';
    const [replied, warned] = await Promise.all([reply, warn, open ? this.post('team', `STOP JEU autour ${of(m.senderName)} : plus un tir, lunettes gardées. Restez près de la personne, à l'abri, ne la laissez pas seule.`, null) : null, open ? this.markReal(m, 'Urgence réelle ici', 0) : null]);
    if (!replied) this.log('error', 'Consigne d\'urgence non envoyée au joueur.');
    alert.warned = warned;
    this.onChange();
  }

  private alert(from: string, text: string, at: string | null): Alert {
    const alert: Alert = { id: randomUUID(), at: at ?? new Date().toISOString(), from, text, warned: null };
    this.alerts = [...this.alerts, alert].slice(-20);
    this.log('alert', `${from} : ${text}`);
    return alert;
  }

  private async post(channel: string, body: string, recipientMembershipId: string | null): Promise<boolean> {
    const message = { id: randomUUID(), channel, body, recipientMembershipId };
    for (let i = 0; i < 6; i++) {
      try {
        await this.commander.request('messages', { method: 'POST', body: message });
        this.log('sent', `[urgence] ${body}`);
        return true;
      } catch {
        await new Promise((r) => setTimeout(r, this.pace.retryMs * (i + 1)));
      }
    }
    return false;
  }

  /* ---------- Initiatives ---------- */

  /** Agit-il de lui-même en ce moment ? Jamais avant le début de la partie, ni pendant une urgence réelle. */
  private get ready(): boolean {
    return this.mode !== 'mute' && !this.held() && !this.silence() && this.commander.state?.live?.gameStatus === 'running';
  }

  private notice(e: GameEvent): void {
    if (!this.ready) return;
    const now = Date.now();
    if (now - (this.known.get(e.key) ?? 0) < (e.key.startsWith('ack:') ? ACK_REPEAT_MS : EVENT_REPEAT_MS)) return;
    this.known.set(e.key, now);
    this.log('received', `Événement : ${e.text}`);
    if (e.goal && this.settings.missionPlan && this.plan) {
      // Repris et perdu sans cesse, un drapeau ne fait pas refaire le plan à chaque fois : la garde s'en charge alors.
      if (e.goal === 'lost' && (now - this.plannedAt) * this.pace.haste > REPLAN_MS) void this.makePlan(`${e.text}. Réagissez : reprendre, ou compenser ailleurs.`);
      return;
    }
    this.events.push({ ...e, at: now });
    this.scheduleInitiative();
  }

  private scheduleInitiative(): void {
    this.schedule(Math.max(this.pace.groupMs, this.initiativeAt - Date.now()));
  }

  /**
   * Un chef offensif reprend la situation de lui-même. Pas pendant qu'on lui parle, et seulement si quelque chose a
   * changé, sinon au bout de trois périodes : sans cela il répéterait le même ordre.
   */
  private initiativeTime(): boolean {
    const { initiativeMinutes, persona } = this.settings;
    const { state } = this.commander;
    // Un plan en cours est déjà son initiative.
    if (!initiativeMinutes || !state || (this.settings.missionPlan && this.plan) || this.planning || !this.autonomous || !this.ready || this.silence() || this.thinking || (persona.style !== 'offensive' && persona.boldness < 7)) return false;
    const period = (initiativeMinutes * 60_000) / this.pace.haste;
    const now = Date.now();
    if (now < this.nextInitiative || now - this.heardAt < period / 2 || !state.live?.members.some((x) => x.membershipId !== state.profile.membershipId && x.position)) return false;
    const seen = JSON.stringify(this.commander.reports.map((r) => [r.id, r.hostile, r.p && r.p.map((v) => v.toFixed(3))]));
    if (seen === this.seenByInitiative && now < this.nextInitiative + 2 * period) return false;
    this.seenByInitiative = seen;
    this.nextInitiative = now + period;
    return true;
  }

  private planSitrep(): void {
    this.sitrepAt = Date.now() + (this.settings.sitrepMinutes * 60_000) / this.pace.haste;
  }

  private unitPlaces(): UnitPlaces {
    const { state, places, refs } = this.commander.situation();
    return new Map((state?.live?.units ?? []).flatMap((u) => {
      const p = places.get(refs.of('U', u.id));
      return p ? [[u.id, p] as const] : [];
    }));
  }

  /** Ses ordres sans accusé, sauf ceux que l'autre commandant a remplacés. */
  private unacked(): GameEvent[] {
    const { state } = this.commander;
    if (!state) return [];
    const now = Date.now() + this.commander.clockSkew;
    const me = state.profile.membershipId;
    return unackedEvents(state.orders.filter((o) => o.senderMembershipId === me && !orderProblem(state, o.unitId, now)), me, now);
  }

  private patrol(): void {
    const { state } = this.commander;
    if (!state || !this.ready) return;
    const serverNow = Date.now() + this.commander.clockSkew;
    for (const e of this.unacked()) this.notice(e);
    this.takeOrders();
    this.quickPerks();
    this.followMissions(state, serverNow);
    void this.announce();
    void this.askSquads();
    for (const { unit, text } of reliefs(this.commander.situation().state!, serverNow)) {
      if (this.tired.has(unit.id)) continue;
      this.tired.add(unit.id);
      this.notice({ key: `tired:${unit.id}`, text });
    }
    const { state: now } = this.commander.situation();
    for (const id of this.tired) if ((fatigueOf(now!, id) ?? 0) < TIRED - 15) this.tired.delete(id);
    if (Date.now() - this.effortSavedAt > 60_000) {
      this.effortSavedAt = Date.now();
      this.commander.saveEffort();
    }

    const units = this.unitPlaces();
    this.keepChronicle(state, units);
    this.commander.situation().ground?.visit((state.live?.members ?? []).flatMap((x) => (x.membershipId !== state.profile.membershipId && x.position && x.status !== 'out' ? [[x.position.lon, x.position.lat] as LonLat] : [])), serverNow);
    this.conduct(serverNow);
    // Ses propres objets, périmés : rien à demander à l'orga.
    for (const { object, why } of toClean(state, units, this.settings.contactMinutes * 60_000, serverNow).slice(0, 3)) {
      if (Date.now() - (this.cleaned.get(object.id) ?? 0) < 60_000) continue;
      this.cleaned.set(object.id, Date.now());
      void this.send(removal(state, object, `Retiré ${object.label ? `« ${object.label} »` : 'un élément'} : ${why}`));
    }

    // Le premier passage donne la référence : il n'y a encore rien à comparer.
    if (!this.last) {
      this.last = sitrep(state, units);
      this.planSitrep();
    } else if (this.initiativeTime()) {
      this.initiativeDue = true;
      this.schedule(this.pace.groupMs);
    } else if (this.settings.sitrepMinutes && Date.now() >= this.sitrepAt) {
      this.planSitrep();
      if (changes(this.last, sitrep(state, units), state.profile.team?.id ?? null).length) {
        this.reportDue = true;
        if (!this.thinking && !this.timer) void this.turn();
      }
    }
  }

  /* ---------- Décision ---------- */

  /** Ce qui est arrivé entre-temps aura son tour. */
  private next(): void {
    if (this.heard.length || this.messages.length || this.directives.length || this.discordAsked.length || this.followUps.length) this.schedule(this.pace.groupMs);
    else if (this.events.length) this.scheduleInitiative();
  }

  private schedule(ms: number): void {
    if (this.thinking) return;
    // Le tri n'attend pas la pause entre deux décisions : il peut y avoir une urgence dite avec d'autres mots.
    const due = this.heard.length ? Date.now() + ms : Math.max(Date.now() + ms, this.restUntil);
    // La première échéance tient : une conversation nourrie ne la repousse pas sans fin. Une question passe devant un événement.
    if (this.timer && this.timer.due <= due) return;
    if (this.timer) clearTimeout(this.timer.id);
    const id = setTimeout(() => {
      this.timer = null;
      void (this.heard.length ? this.sort().then(() => (this.thinking ? undefined : Date.now() < this.restUntil ? this.next() : this.turn())) : this.turn());
    }, due - Date.now());
    this.timer = { due, id };
  }

  private async turn(): Promise<void> {
    const initiative = this.initiativeDue && this.ready;
    this.initiativeDue = false;
    const report = this.reportDue && this.ready;
    this.reportDue = false;
    const messages = this.messages.splice(0);
    const directives = this.directives.splice(0);
    const fresh = this.events.splice(0).filter((e) => Date.now() - e.at < OLD_QUESTION_MS);
    // Une question arrivée avant l'heure de l'initiative n'emporte pas les événements : ils attendent leur tour.
    const early = Date.now() < this.initiativeAt;
    // Accusé ou remplacé pendant l'attente : il n'y a plus rien à relancer.
    const pending = new Set(this.unacked().map((e) => e.key));
    let events = early || !this.ready ? [] : fresh.filter((e) => !e.key.startsWith('ack:') || pending.has(e.key));
    if (early) this.events = fresh;
    const { state: before } = this.commander;
    const current = before && sitrep(before, this.unitPlaces());
    const moved = report && this.last && current ? changes(this.last, current, before.profile.team?.id ?? null) : [];
    const discord = this.discordAsked.splice(0);
    const asked = [...directives, ...messages.map((m) => m.body), ...discord.map((m) => m.text)];
    // Une question sur le passé se traite seule : un événement tombé en même temps ferait donner des ordres. Il attend le tour suivant.
    if (events.length && asked.length && asked.every(asksPast)) {
      this.events = events;
      events = [];
    }
    // Des inconnus de Discord seuls à parler : la réponse reste sur Discord, quoi qu'ils demandent.
    const outsiders = discord.length > 0 && !directives.length && !messages.length && !events.length && !discord.some((m) => m.leader);
    const follow = this.followUps.splice(0).filter((f) => this.ready && this.missions.includes(f.mission));
    const answers = messages.filter((m) => !this.recognized(m)).flatMap((m) => {
      const a = this.answers.get(m.id);
      this.answers.delete(m.id);
      return a ? [{ ...a, m, hostile: chatEvent({ ...m, channel: 'team' }) !== null }] : [];
    });
    const hints = messages.filter((m) => !this.recognized(m) && !this.sequels.has(m.id) && !answers.some((a) => a.m === m)).flatMap((m) => this.commander.reports.filter((r) => r.id === m.id && !r.hostile).map((r) => ({ r, channel: m.channel as string })));
    /** Ces messages sont des ordres : ils peuvent faire bouger des unités, même s'ils parlent d'une situation déjà traitée. */
    const orderers = messages.filter((m) => this.commands.delete(m.id));
    /** Rien que des indices et leurs suites : une réponse, une seule unité, pas de manœuvre. */
    // Un tracé demandé n'est pas un simple indice : le dessin ne doit pas être refusé.
    const calm = !orderers.length && !asked.some(asksDrawing) && messages.length + follow.length > 0 && hints.length + answers.length === messages.length && !answers.some((a) => a.hostile) && !directives.length && !events.length && !discord.length && !moved.length;
    // « surveiller » : les positions d'observation passent en premier.
    this.commander.focus({ texts: calm && hints.length ? [`surveiller ${reportName(hints.at(-1)!.r)}`] : [...asked, ...events.map((e) => e.text)], from: this.whereIs(messages.at(-1)?.senderMembershipId ?? null) });
    const { state, summary, terrain, refs, ground } = this.commander.situation();
    if (!state || this.silence() || !(asked.length || events.length || moved.length || follow.length || initiative)) {
      this.commander.focus(null);
      if (this.events.length) this.scheduleInitiative();
      return;
    }
    const serverNow = Date.now() + this.commander.clockSkew;
    const cases = this.cases(messages, serverNow);
    /** Rien d'autre à traiter que des situations reconnues : leurs ordres suffisent. */
    const only = !orderers.length && cases.length > 0 && cases.length === messages.length && !directives.length && !events.length && !discord.length && !moved.length && !follow.length;
    const reports = hints.map(({ r, channel }) => {
      const ref = r.p && refs.of('S', r.id);
      const look = ref && ground?.askedRef === ref ? (terrain.asked.map((x) => /^(P\d+) observation/.exec(x)?.[1]).find((x) => x) ?? null) : null;
      return instructions(r, ref, scout(state, r, serverNow, (u) => busy(this.missions, u)), look, channel, this.autonomous);
    });
    for (const { m, mission, answer } of answers) {
      const mark = mission.target && state.objects.find((o) => o.ownerMembershipId === state.profile.membershipId && o.style.affiliation === 'unknown' && distance(middle(o.geometry), mission.target!) < SAME_REPORT_M);
      reports.push(answerText(mission, answer, m.senderName, m.channel, mark ? refs.of('M', mark.id) : null, this.whereIs(m.senderMembershipId)));
    }
    for (const m of orderers) reports.push(`${m.senderName} vous donne un ordre : accusez-en réception dans votre "say" en reprenant l'essentiel, et exécutez-le dans la même réponse. Un "order" pour chaque unité à qui il donne une tâche. Rien au-delà : ni assaut ni déplacement qu'il n'a pas demandé, sauf l'appui dont son ordre a besoin. Une consigne à faire passer se dit à toute l'équipe, sans déplacer personne.`);
    for (const m of orderers) {
      const id = askedPerk(m.body);
      const problem = id && (this.settings.usePerks ? perkProblem(state, id, serverNow) : 'votre réglage vous interdit les perks');
      if (problem) reports.push(`Le perk demandé, ${PERK_NAME[id]}, est INDISPONIBLE : ${problem}. Dites-le avec cette raison ; ne l'annoncez pas comme lancé.`);
    }
    const sequels = messages.flatMap((m) => this.sequels.get(m.id) ?? []);
    for (const m of messages) this.sequels.delete(m.id);
    reports.push(...cases.map((x) => x.h.text), ...sequels);
    if (cases.length > 1) reports.push(`Répondez à chacun, par son nom, le plus grave d'abord : ${cases.map((x) => x.c.m.senderName).join(', puis ')}. Un seul "say" suffit.`);
    const located = messages.some((m) => this.commander.reports.some((r) => r.id === m.id && r.p));
    if (located && !hints.length) reports.push('Le code a déjà marqué ce signalement au bon endroit : ne posez pas d\'autre marqueur pour lui.');
    /** Unités qui voient un ennemi et demandent quoi faire : les déplacer les ferait repérer. */
    const watchers = messages.filter((m) => (kindsOf(m.body).includes('request') || this.triaged.get(m.id)?.card?.id === 'contact') && this.commander.reports.some((r) => r.id === m.id && r.hostile)).map((m) => this.unitOfMember(m.senderMembershipId)?.id);
    if (watchers.length) reports.push('Qui observe un ennemi sans être vu garde sa position et le visuel, sans tirer : ne le déplacez pas. Dites-lui quand il pourra agir, et placez une autre unité en appui si besoin.');
    // Demande de tracé : le modèle l'oublie ou se trompe de format, un exemple avec la bonne référence l'aide.
    const sketch = !calm && !cases.length && asked.some(asksDrawing);
    if (sketch) {
      const unit = this.unitOfMember(messages.at(-1)?.senderMembershipId ?? null);
      const ref = unit ? refs.of('U', unit.id) : 'U1';
      reports.push(`ON VOUS DEMANDE UN TRACÉ SUR LA CARTE : une action "addDrawing" par tracé demandé, avant les ordres. "ref" est une référence du résumé (U, M, Z, F, L, P), jamais un nom. Un "say" seul ne suffit pas.
- Zone autour d'un lieu : {"type":"addDrawing","shape":"polygon","places":[{"ref":"${ref}","bearingDeg":45,"distanceM":100},{"ref":"${ref}","bearingDeg":135,"distanceM":100},{"ref":"${ref}","bearingDeg":225,"distanceM":100},{"ref":"${ref}","bearingDeg":315,"distanceM":100}],"radiusM":null,"label":"Zone à tenir","affiliation":"friend","to":null}. Zone à éviter : "affiliation":"hostile", autour du lieu dangereux.
- Un simple lieu : {"type":"addMarker","icon":"waypoint-point","affiliation":"friend","label":"À fouiller","comment":"","place":{"ref":"${ref}","bearingDeg":45,"distanceM":100},"to":null}.
- Axe ou flèche : "shape":"arrow", "places" du départ vers l'arrivée ; "friend" pour les nôtres, "hostile" pour l'ennemi, "label" clair (« Axe d'attaque Alpha »).`);
    }
    const open = this.contacts(this.whereIs(messages.at(-1)?.senderMembershipId ?? null));
    if (open.length && !calm && !cases.length) reports.push(`CONTACTS EN COURS (déjà sur la carte, ne les re-marquez pas) : ${open.map((k, i) => `${i + 1}. ${k.text}`).join(' ; ')}.`);
    if (initiative) reports.push(INITIATIVE);
    const request = { plan: this.settings.missionPlan && this.plan ? planText(this.plan) : null, reports, calm: calm || only || (!orderers.length && sequels.length > 0 && sequels.length + cases.length === messages.length), follow: follow.map((f) => nudgeText(f.mission, f.why, serverNow)), waiting: this.missions.filter((m) => m.nudges <= MAX_NUDGES).map((m) => waitingText(m, serverNow)), messages, directives, discord, changes: moved, events: events.map((e) => (e.objectId ? `${e.text} (${refs.of('M', e.objectId)} dans le résumé)` : e.text)) };
    if (events.length || moved.length) this.initiativeAt = Date.now() + DOCTRINE[this.settings.persona.style].initiativeMs / this.pace.haste;
    const mine = new AbortController();
    this.thinking = mine;
    this.onChange();
    /** Bouts des axes déjà tracés dans ce tour. */
    const axes: LonLat[] = [];
    const give = async (a: Action, points: readonly LonLat[] = [], quiet = false): Promise<void> => {
      const now = this.commander.situation();
      if (mine.signal.aborted || !now.state || this.silence()) return;
      const places = new Map([...now.places, ...points.map((p, i) => [`X${i}`, p] as const)]);
      const done = planAction(a, { ...now, places, state: now.state, now: Date.now() + this.commander.clockSkew });
      if ('refused' in done) return quiet ? undefined : this.log('refused', `${describe(a)} : ${done.refused}`);
      if (a.type === 'order' && done.plan.points[0] && isRecon(a.text)) this.recon.set(done.plan.id, { what: 'ce que vous avez demandé', target: null, goal: done.plan.points[0], unitName: a.unit });
      await this.execute(done.plan);
    };
    /** Un même tracé, pour la même affaire, n'est pas posé deux fois. */
    const draw = async ({ action, points }: Draw): Promise<void> => {
      const label = 'label' in action ? action.label : null;
      const twin = label && this.commander.state?.objects.some((o) => o.ownerMembershipId === state.profile.membershipId && o.label === label && (!points[0] || distance(middle(o.geometry), points[0]) < SAME_AREA_M));
      if (!twin) await give(action, points);
    };
    let settle: () => Promise<void> = () => Promise.resolve();
    let said = false;
    /** L'ordre d'un joueur est annoncé, mais aucun ordre n'est encore parti pour l'exécuter. */
    let unkept = false;
    /** null : tout a été refusé. Faux : rien n'est parti, panne. */
    let marked = false;
    let claimed = false;
    /** Un repère à lui est bien sur la carte, posé à l'instant ou depuis peu. */
    const shown = () => marked || axes.length > 0 || !!this.commander.state?.objects.some((o) => o.ownerMembershipId === state.profile.membershipId && Date.now() + this.commander.clockSkew - Date.parse(o.createdAt) < 10 * 60_000);
    let acted: boolean | null = null;
    try {
      const turns = buildTurns(state, this.settings, summary, this.notes, this.proposals.map((p) => p.plan.text), request, Date.now(), terrain.asked, this.channelId ? this.room : null, this.chronicle);
      // Un contact déjà situé sur la carte : un second marqueur à la place du joueur tromperait.
      const spotted = this.settings.contactSheet && this.commander.reports.some((r) => r.p);
      for (const x of cases) for (const d of x.h.draw) if (!(spotted && d.action.type === 'addMarker' && d.action.affiliation === 'unknown' && d.action.label.includes('(vu d\'ici)'))) await draw(d);
      if (mine.signal.aborted) return;
      const ordered = new Set<string | null>();
      /** Second essai après un refus partiel : seul l'ordre manquant est attendu. */
      let partial = false;
      let launched = false;
      let drawn = false;
      let onlyDraw = false;
      const spoken: string[] = [];
      /** Personne ne reste sans réponse ni sans l'ordre indispensable : ce que le modèle a oublié, le code le donne. */
      settle = async () => {
        for (const { c, h } of cases) {
          const named = [c.m.senderName, c.unit?.name ?? ''].map((n) => plain(n)).filter((n) => n.trim());
          const channel = h.dm ? 'dm' : (c.m.channel as 'team' | 'command' | 'dm');
          if (!(h.direct && h.fact) && !(cases.length === 1 ? said && (!h.need || spoken.some((t) => h.need!.re.test(plain(t)))) : spoken.some((t) => named.some((n) => plain(t).includes(n)) && (!h.need || h.need.re.test(plain(t)))))) await give({ type: 'say', channel, to: channel === 'dm' ? c.m.senderName : null, text: h.fallback });
          if (h.note) await give({ type: 'remember', text: h.note });
          if (h.fact) await give({ type: 'say', channel: c.m.channel as 'team' | 'command' | 'dm', to: c.m.channel === 'dm' ? c.m.senderName : null, text: h.fact });
          for (const m of h.must) {
            if (ordered.has(null) || ordered.has(m.unit.id)) continue;
            ordered.add(m.unit.id);
            await give({ type: 'order', unit: m.unit.name, text: isRecon(m.text) && (m.ref || m.at) ? asksReport(m.text) : m.text, place: m.at ? { ref: 'X0', bearingDeg: null, distanceM: null } : m.ref ? { ref: m.ref, bearingDeg: null, distanceM: null } : null }, m.at ? [m.at] : []);
          }
          if (h.collect && !state.objects.some((o) => o.style.iconKey === 'casualty-collect-point')) await give({ type: 'addMarker', icon: 'casualty-collect-point', affiliation: 'friend', label: 'Regroupement des touchés', comment: '', place: { ref: h.collect, bearingDeg: null, distanceM: null }, to: null });
        }
      };
      const fallbacks = [
        ...hints.map(({ r, channel }) => ({ by: r.by, channel, text: `Bien reçu ${r.by}. Restez à couvert et observez.` })),
        ...answers.map(({ m, mission, answer }) => ({ by: m.senderName, channel: m.channel as string, text: answer === 'report' ? `Merci ${m.senderName}, c'est noté.` : nudgeFallback(mission, 'arrived') })),
        ...follow.map((f) => ({ by: '', channel: 'team', text: nudgeFallback(f.mission, f.why) })),
      ];
      if (only && cases.every((x) => x.h.direct)) return await settle();
      const reported = answers.filter((a) => a.answer === 'report').map((a) => a.mission.unitId);
      const tooMuch = (a: Action, plan: Plan | null): string | null => {
        if (a.type === 'say') return null;
        if (a.type === 'removeMarker' && reported.length) return null;
        if (a.type !== 'order' || ordered.size) return 'un simple indice, une seule unité va voir';
        if (hints.length) return null;
        return !reported.length ? 'une question ne donne pas d\'ordre' : plan && !reported.includes(unitOf(plan) ?? '') ? 'un compte rendu ne déplace que l\'unité qui l\'a fait' : null;
      };
      for (let attempt = 1; attempt <= 2; attempt++) {
        const asked0 = Date.now();
        const reply = await this.brain.ask(this.side, directives.length ? 2 : asked.length || follow.length ? 1 : 0, turns, replySchema, mine.signal);
        if (mine.signal.aborted) return;
        const { options } = reply.reflexion;
        this.log('decided', options.length ? `${reply.reason} (${seconds(asked0)}, options pesées : ${options.join(' / ')})` : reply.reason);
        const refusals: string[] = [];
        const accepted: string[] = [];
        let lostOrder = false;
        for (const raw of reply.actions) {
          const looks = raw.type === 'order' && raw.place !== null && raw.unit !== 'all' && ((calm && hints.length > 0) || isRecon(raw.text));
          const action = looks ? { ...raw, text: asksReport(raw.text) } : raw;
          // Les contacts sont marqués par le code : un second marqueur du modèle ne ferait que doubler.
          if (this.settings.contactSheet && action.type === 'addMarker' && action.affiliation !== 'friend' && this.commander.reports.length && !asked.some(asksDrawing)) continue;
          if (action.type === 'perk' && launched) continue;
          // De lui-même, un seul ordre à la fois.
          if (initiative && !asked.length && !events.length && action.type === 'order' && ordered.size) continue;
          const silence = this.silence();
          if (silence) return this.log('refused', `Rien n'est envoyé : ${silence}`);
          // Relu à chaque action : le terrain a pu changer pendant que le modèle réfléchissait.
          const now = this.commander.situation();
          if (!now.state) return;
          const ctx = { ...now, state: now.state, discord: this.channelId !== null, now: Date.now() + this.commander.clockSkew, asked: directives };
          const barred = outsiders ? outsidersOnly(action) : moved.length && !asked.length && !events.length ? reportOnly(action) : asked.length && asked.every(asksPast) ? recapOnly(action) : null;
          let result = barred ? { refused: barred } : planAction(action, ctx);
          if ('plan' in result) {
            const text = 'text' in action ? action.text : '';
            const end = result.plan.points.at(-1);
            // L'orga peut autoriser lui-même le tir ou un déplacement ; le piège, lui, vaut pour tous.
            const open = this.open.filter((o) => Date.now() - o.at < OPEN_MS && !(o.kind === 'fire' || o.kind === 'civil' ? directives.some(grantsFire) : directives.length));
            const move = action.type === 'order' ? { unitId: unitOf(result.plan), from: result.plan.from, to: result.plan.points[0] ?? null } : null;
            const why =
              (action.type === 'say' || action.type === 'order' ? forbidden(open, now.state, text, move) : null) ??
              (action.type === 'addMarker' && ((action.affiliation !== 'friend' && (located || cases.some((x) => x.h.draw.length))) || cases.some((x) => x.h.draw.some((d) => d.action.type === 'addMarker' && d.action.icon === action.icon))) ? 'le code l\'a déjà marqué au bon endroit' : null) ??
              (only && action.type === 'say' && cases.length === 1 && cases[0]!.c.kinds.some((k) => k === 'fire' || k === 'civil') && !holdsFire(text) ? 'dites clairement de ne pas tirer' : null) ??
              (move?.to && move.unitId && watchers.includes(move.unitId) && !directives.length ? 'cette unité observe l\'ennemi sans être vue : elle garde sa position, "place" vaut null' : null) ??
              (action.type === 'say' && action.channel !== 'dm' && cases.some((x) => x.h.dm) ? `c'est à dire en privé : "channel":"dm", "to":"${cases.find((x) => x.h.dm)!.c.m.senderName}"` : null) ??
              (only && cases.every((x) => x.h.orders === 'none') && ['addMarker', 'addDrawing', 'moveMarker'].includes(action.type) ? 'rien à dessiner pour cela' : null) ??
              (only && cases.some((x) => x.c.card) && (action.type === 'addMarker' || action.type === 'addDrawing') && action.affiliation !== 'friend' && !cases.some((x) => namedObjects({ s: now.state! }, x.c.m.body).length) ? 'personne n\'a donné la distance et la direction : demandez-les, sans marquer au hasard' : null) ??
              (only && action.type === 'say' && cases.length === 1 && !said && cases[0]!.h.need && !cases[0]!.h.need.re.test(plain(text)) ? cases[0]!.h.need.why : null) ??
              (action.type === 'say' ? (cases.find((x) => x.h.ban?.re.test(plain(text)))?.h.ban?.why ?? null) : null) ??
              (action.type === 'say' || action.type === 'order' ? sunProblem(now.state.sky, text) : null) ??
              (action.type === 'order' && ATTACK.test(plain(text)) && !directives.length && now.state.sky?.light === 'dark' && gearOf(now.state, unitOf(result.plan)) === 'none' ? 'nuit sombre, et cette unité n\'a rien pour y voir : pas d\'assaut, elle tient sur place' : null) ??
              (action.type === 'addDrawing' && action.shape === 'arrow' && axes.some((p) => distance(p, end!) < SAME_REPORT_M) ? 'le code a déjà tracé cet axe' : null) ??
              (only ? this.offPlan(result.plan, action, cases, now.places) : null);
            if (why) result = { refused: why };
          }
          const extra = calm ? tooMuch(action, 'plan' in result ? result.plan : null) : null;
          if (extra) {
            if (action.type !== 'none') this.log('refused', `${describe(action)} : ${extra}`);
            continue;
          }
          if (onlyDraw && action.type !== 'addDrawing' && action.type !== 'addMarker') continue;
          if (partial && !onlyDraw && (action.type !== 'order' || ('plan' in result && ordered.has(unitOf(result.plan))))) continue;
          if (action.type === 'none' && asked.length) {
            refusals.push('Ne rien faire : quelqu\'un attend votre réponse, même pour dire que vous ne savez pas');
            this.log('refused', refusals.at(-1)!);
          } else if ('refused' in result) {
            refusals.push(`${describe(action)} : ${result.refused}`);
            this.log('refused', refusals.at(-1)!);
            lostOrder ||= action.type === 'order';
          } else {
            accepted.push(result.plan.text);
            if (action.type === 'order') {
              ordered.add(unitOf(result.plan));
              unkept = false;
            }
            launched ||= action.type === 'perk';
            said ||= action.type === 'say';
            if (action.type === 'say') spoken.push(action.text);
            if (looks && action.type === 'order' && result.plan.points[0]) {
              const r = hints.at(-1)?.r;
              this.recon.set(result.plan.id, {
                what: r ? `ce que ${r.by} a signalé (${r.what.toLowerCase()})` : `ce point (votre ordre : ${quote(raw.type === 'order' ? raw.text : '')})`, target: r?.p ?? null, goal: result.plan.points[0],
                unitName: state.live?.units.find((u) => u.id === unitOf(result.plan))?.name ?? action.unit,
              });
            }
            acted = (await this.execute(result.plan)) || !!acted;
            drawn ||= action.type === 'addDrawing' || (action.type === 'addMarker' && (onlyDraw || asked.some(asksMark)));
            if (['addDrawing', 'addMarker', 'moveMarker'].includes(action.type) || (action.type === 'order' && result.plan.points.length)) marked = true;
            if (action.type === 'say' && CLAIMS_MARK.test(plain(action.text))) claimed = true;
            if (action.type === 'addDrawing' && action.shape === 'arrow') axes.push(result.plan.points.at(-1)!);
            // Ordre d'attaque avec un lieu : son axe va sur la carte, sans compter sur le modèle.
            const [from, to] = [result.plan.from, result.plan.points[0]];
            if (action.type === 'order' && from && to && ATTACK.test(plain(action.text)) && distance(from, to) > SAME_REPORT_M && !axes.some((p) => distance(p, to) < SAME_REPORT_M)) {
              axes.push(to);
              const name = state.live?.units.find((u) => u.id === unitOf(result.plan))?.name ?? action.unit;
              const unitId = unitOf(result.plan);
              const d = shape('arrow', [from, to], `Axe d'attaque ${name}`, 'friend', unitId && this.commander.situation().refs.of('U', unitId));
              // En ligne droite, il traverserait une zone interdite : pas d'axe, l'ordre suffit.
              await give(d.action, d.points, true);
            }
          }
          if (mine.signal.aborted) return;
        }
        // Qui signale reçoit toujours une réponse, même si le modèle n'a pensé qu'à l'ordre.
        for (const { by, channel, text } of calm && !said ? fallbacks : []) {
          said = true;
          const now = this.commander.situation();
          const reply = now.state && planAction({ type: 'say', channel: channel as 'team' | 'command' | 'dm', to: channel === 'dm' ? by : null, text }, { ...now, state: now.state });
          if (reply && 'plan' in reply) await this.execute(reply.plan);
          if (mine.signal.aborted) return;
        }
        // Situation reconnue : le code complète, sans refaire attendre le joueur.
        if (cases.length && (accepted.length || attempt === 2)) return await settle();
        // Le reste est parti, le tracé manque : redemandé seul, une fois.
        if ((sketch ? !drawn : claimed && !shown()) && !axes.length && accepted.length && attempt === 1) {
          onlyDraw = true;
          turns.push({ role: 'user', content: `Ceci est accepté, ne le répétez pas :\n${accepted.map((t) => `- ${t}`).join('\n')}${refusals.length ? `\nRefusé :\n${refusals.map((r) => `- ${r}`).join('\n')}` : ''}\nIl manque le tracé demandé. Donnez seulement les actions "addDrawing" ou "addMarker", avec des références du résumé.` });
          continue;
        }
        // Tout est refusé : le joueur attendrait pour rien. L'IA apprend pourquoi et a droit à un seul autre essai.
        if (refusals.length < reply.actions.length) {
          if (moved.length) this.last = current;
          // Un ordre refusé parmi d'autres laisserait la manœuvre sans son assaut : il est redemandé, une fois.
          unkept ||= lostOrder && !ordered.size && orderers.some((m) => !asksPast(m.body));
          // « Bravo et Charlie attaquent », sans aucun "order" : personne ne bouge.
          // shortcut: ne voit pas l'unité oubliée quand une autre a eu son ordre ; à compter unité par unité si cela arrive en jeu.
          const forgot = !lostOrder && said && !ordered.size && !spoken.some((t) => DENIES.test(plain(t))) && (orderers.some((m) => movesUnits(m.body) && namedUnit(state, m.body, null)) || (!calm && !outsiders && asked.length > 0 && !asked.every(asksPast) && spoken.some((t) => SENDS.test(plain(t)))));
          unkept ||= forgot;
          if (!lostOrder && !forgot || (!ordered.size && !calm && !unkept)) return;
          partial = true;
          turns.push({ role: 'user', content: `Ceci est accepté, ne le répétez pas :\n${accepted.map((t) => `- ${t}`).join('\n')}\n${forgot ? 'Vous annoncez un mouvement, mais aucun ordre n\'est parti : personne ne bouge. Donnez maintenant un "order", avec son lieu, à chaque unité concernée.' : `Ces ordres sont refusés :\n${refusals.map((r) => `- ${r}`).join('\n')}\nRedonnez seulement les ordres refusés, corrigés d'après la raison. Si l'un d'eux n'est plus utile, "none".`}` });
          continue;
        }
        // La réponse est déjà partie : seul un ordre peut encore manquer.
        if (said) partial = true;
        turns.push({ role: 'user', content: `Vos actions viennent d'être refusées et rien n'est parti :\n${refusals.map((r) => `- ${r}`).join('\n')}\nRecommencez autrement, en répondant à ce qui est à traiter.` });
      }
    } catch (err) {
      if (mine.signal.aborted) return;
      if (!(err instanceof BrainError)) console.error(err);
      this.log('error', err instanceof BrainError ? err.message : 'Erreur interne : ce tour est abandonné.');
      acted ??= false;
      // IA en panne : ces situations n'attendent pas, le code répond.
      await settle();
    } finally {
      // Qui donne un ordre sait toujours qu'il est reçu, même si le modèle a agi sans le dire.
      if (acted !== false && !said && !mine.signal.aborted) for (const m of orderers) this.confirm(m, !acted ? 'je ne peux pas l\'exécuter tel quel. Précisez l\'unité et le lieu' : this.autonomous ? 'c\'est lancé' : 'je m\'en occupe');
      // Il vient de dire « Bravo part au nord », et rien n'est parti : il le corrige lui-même.
      if (said && unkept && !mine.signal.aborted) for (const m of orderers) this.confirm(m, 'correction, l\'ordre n\'est pas parti. Précisez l\'unité et le lieu');
      // « J'ai marqué la carte », sans aucun repère : le joueur chercherait une panne.
      if (claimed && !shown() && !mine.signal.aborted) for (const m of messages.slice(-1)) this.reply(m, `${m.senderName}, correction : je n'ai rien pu marquer sur la carte. Dites-moi quel lieu vous voulez voir marqué.`);
      if (this.thinking === mine) {
        this.thinking = null;
        this.commander.focus(null);
        this.restUntil = Date.now() + this.pace.restMs;
        this.onChange();
        this.next();
      }
    }
  }

  private whereIs(membershipId: string | null): LonLat | null {
    const p = this.commander.state?.live?.members.find((m) => m.membershipId === membershipId)?.position;
    return p ? [p.lon, p.lat] : null;
  }

  /** Vrai : parti, ou en attente du clic de l'orga. */
  private async execute(plan: Plan): Promise<boolean> {
    if (!plan.path) {
      if (!plan.text) return false;
      this.store.update((d) => {
        const s = d.sessions[this.side];
        if (s) s.notes = [...(s.notes ?? []), plan.text].slice(-MAX_NOTES);
      });
      this.log('decided', `Note : ${plan.text}`);
      return true;
    }
    const { state } = this.commander;
    if (plan.needsClick && (!this.autonomous || (plan.path === 'orders' && state && isShared(state, unitOf(plan))))) {
      if (this.proposals.length >= MAX_PROPOSALS) {
        this.log('refused', `${plan.text} : trop de propositions attendent déjà`);
        return false;
      }
      this.proposals = [...this.proposals, { id: plan.id, at: new Date().toISOString(), plan }];
      this.log('proposed', plan.text);
      return true;
    }
    return (await this.send(plan)) === 'sent';
  }

  /** MapLink ne montre pas à un commandant les ordres de l'autre (D123) : l'IA annonce les siens. Un échec ne gêne pas l'ordre. */
  private async tellPeers(plan: Plan): Promise<void> {
    const { state } = this.commander;
    if (!state || !peers(state).length) return;
    const body = plan.text.slice(0, 500);
    try {
      await this.commander.request('messages', { method: 'POST', body: { id: randomUUID(), channel: 'command', body, recipientMembershipId: null } });
      this.log('sent', `[commandement] ${body}`);
    } catch {
      this.log('error', 'L\'autre commandant n\'a pas été prévenu de cet ordre.');
    }
  }

  /** L'ordre d'aller voir est parti : le compte rendu est attendu à partir de maintenant. */
  private expectReport(plan: Plan): void {
    const recon = this.recon.get(plan.id);
    const unitId = unitOf(plan);
    this.recon.delete(plan.id);
    if (!recon || !unitId) return;
    const now = Date.now() + this.commander.clockSkew;
    this.missions = [...this.missions.filter((m) => m.unitId !== unitId), { ...recon, id: plan.id, unitId, sentAt: now, arrivedAt: null, heardAt: now, nudges: 0 }].slice(-MAX_MISSIONS);
  }

  private async send(plan: Plan): Promise<'sent' | 'refused' | 'offline'> {
    this.sends = this.sends.filter((t) => Date.now() - t < 60_000);
    // Retirer ses propres marques ne coûte rien : remplacer un marqueur ne doit pas faire taire le commandant.
    const free = plan.method === 'DELETE';
    // Les dessins s'arrêtent avant : un ordre ou une réponse doit toujours pouvoir partir.
    if (!free && this.sends.length >= MAX_SENDS_PER_MINUTE - (plan.path === 'objects' ? SPARE_SENDS : 0)) {
      this.log('refused', `${plan.text} : trop d'envois en une minute`);
      return 'refused';
    }
    if (!free) this.sends.push(Date.now());
    // Les exemplaires d'un même repère ne comptent que pour un envoi ; un nouvel essai reprend là où l'on s'est arrêté.
    const left = [{ path: plan.path!, body: plan.body }, ...(plan.also ?? [])];
    let passed = false;
    for (let attempt = 1; ; attempt++) {
      if (plan.path === 'discord') {
        // Relu à l'envoi : le salon a pu changer pendant que la proposition attendait.
        const { state } = this.commander;
        const text = (plan.body as { text: string }).text;
        const problem = !this.channelId || !this.discord ? 'aucun salon Discord relié' : state && discordProblem(state, text);
        const done = problem ? 'refused' : await this.discord!.send(this.channelId!, text, nonceOf(plan.id));
        if (done === 'sent') {
          this.room = [...this.room, `vous : ${quote((plan.body as { text: string }).text)}`].slice(-MAX_ROOM);
          this.log('sent', plan.text);
          return done;
        }
        if (done === 'offline' && attempt < 3) {
          await new Promise((r) => setTimeout(r, this.pace.retryMs));
          const silence = this.mode === 'mute' ? 'mode Muet' : this.silence();
          if (!silence) continue;
          this.log('refused', `${plan.text} : ${silence}`);
          return 'refused';
        }
        this.log(done === 'offline' ? 'error' : 'refused', `${plan.text} : ${problem ?? (done === 'offline' ? 'Discord injoignable' : 'refusé par Discord, voyez les droits du bot sur ce salon')}`);
        return done;
      }
      try {
        for (; left.length; left.shift()) {
          try {
            await this.commander.request(left[0]!.path, { method: plan.method, body: left[0]!.body ?? undefined });
            passed = true;
          } catch (err) {
            // Un joueur parti entre-temps ne prive pas les autres de leur exemplaire.
            const gone = err instanceof ApiError && err.status >= 400 && err.status < 500;
            if (!gone || (left.length === 1 && !passed)) throw err;
          }
        }
        this.log('sent', plan.text);
        const { text } = plan;
        if ((plan.path === 'messages' || plan.path === 'orders') && asksGear(text)) this.gearAskedAt = Date.now();
        if (plan.path!.startsWith('perks/')) this.record(plan.text);
        if (plan.path === 'orders') {
          this.markOrder(plan);
          void this.tellPeers(plan);
          this.expectReport(plan);
          this.record(plan.text);
        }
        return 'sent';
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        const offline = status === 0 || status >= 500;
        // Un perk peut être parti malgré l'erreur : le renvoyer le paierait deux fois.
        if (offline && attempt < 3 && !plan.path!.startsWith('perks/')) {
          await new Promise((r) => setTimeout(r, this.pace.retryMs));
          // Coupé ou mis en pause entre deux essais : l'envoi s'arrête là.
          const silence = this.mode === 'mute' ? 'mode Muet' : this.silence();
          if (!silence) continue;
          this.log('refused', `${plan.text} : ${silence}`);
          return 'refused';
        }
        this.log(offline ? 'error' : 'refused', `${plan.text} : ${err instanceof Error ? err.message : 'envoi impossible'}`);
        return offline ? 'offline' : 'refused';
      }
    }
  }
}

const of = (name: string) => (/^[aeiouyàâéèêëîïôöùûü]/i.test(name) ? `d'${name}` : `de ${name}`);
const unitOf = (plan: Plan) => (plan.body as { unitId: string | null }).unitId;

/** Un point de situation informe : il ne donne ni ordre ni marqueur, même en Autonome. */
const reportOnly = (a: Action): string | null =>
  (a.type === 'say' && (a.channel === 'team' || a.channel === 'command')) || a.type === 'none' || a.type === 'remember' ? null : 'un point de situation ne contient qu\'un message à l\'équipe';
const recapOnly = (a: Action): string | null => (a.type === 'say' || a.type === 'none' || a.type === 'remember' ? null : 'une question sur le passé n\'appelle pas d\'ordre');
/** Sans le rôle choisi par l'orga, Discord n'agit pas sur la partie : n'importe qui du serveur pourrait sinon y donner des ordres. */
const outsidersOnly = (a: Action): string | null =>
  (a.type === 'say' && a.channel === 'discord') || a.type === 'none' ? null : 'un message Discord sans rôle de directive ne reçoit qu\'une réponse sur Discord';
/** Discord limite cet identifiant à 25 caractères. */
const nonceOf = (id: string) => id.replaceAll('-', '').slice(0, 25);

/** Action refusée, en clair pour l'orga. */
function describe(a: Action): string {
  switch (a.type) {
    case 'say':
      return `Message « ${a.text} »`;
    case 'order':
      return `Ordre à ${a.unit} « ${a.text} »`;
    case 'addMarker':
      return `Marqueur « ${a.label} »`;
    case 'addDrawing':
      return `Dessin « ${a.label} »`;
    case 'moveMarker':
      return `Déplacer ${a.ref}`;
    case 'removeMarker':
      return `Retirer ${a.ref}`;
    case 'perk':
      return `Perk ${a.perk}`;
    default:
      return 'Note';
  }
}
