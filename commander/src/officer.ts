import { randomUUID } from 'node:crypto';
import type { Message } from '@bse/shared';
import type { LonLat } from '@web/objects/geometry';
import { planAction, planProblem, replySchema } from './actions';
import { ApiError } from './api';
import { BrainError, type Brain } from './brain';
import { Commander } from './commander';
import { EMERGENCY_REPLY, isEmergency } from './emergency';
import { calls, DEFAULT_SETTINGS, type Settings } from './profile';
import { buildTurns } from './prompt';
import type { Alert, CampView, Entry, Plan, Proposal, Side } from './protocol';
import { emergencyWords, type Store } from './store';
import type { Ground } from './terrain/ground';

/** Messages rapprochés regroupés, et souffle entre deux réponses. */
export interface Pace {
  groupMs: number;
  restMs: number;
  retryMs: number;
}
export const PACE: Pace = { groupMs: 2_000, restMs: 5_000, retryMs: 1_500 };
const MAX_SENDS_PER_MINUTE = 12;
const MAX_JOURNAL = 200;
const MAX_NOTES = 12;
const MAX_PROPOSALS = 20;
/** Au-delà, la situation a changé : une proposition ne part plus, un message n'appelle plus de réponse. */
const STALE_MS = 10 * 60_000;
const OLD_QUESTION_MS = 3 * 60_000;
const EMERGENCY_REPEAT_MS = 60_000;

/** Ce qui fait agir un commandant : écoute, décide, contrôle, propose, envoie. Un par camp, rien de commun entre eux que `brain`. */
export class Officer {
  readonly commander: Commander;
  private journal: Entry[] = [];
  private proposals: Proposal[] = [];
  private alerts: Alert[] = [];
  private seen = new Set<string>();
  private messages: Message[] = [];
  private directives: string[] = [];
  private sends: number[] = [];
  private warned = new Map<string, number>();
  private timer: NodeJS.Timeout | null = null;
  private thinking: AbortController | null = null;
  private restUntil = 0;

  constructor(
    readonly side: Side,
    private readonly store: Store,
    private readonly brain: Brain,
    private readonly onChange: () => void,
    private readonly pace: Pace = PACE,
    ground: Ground | null = null,
  ) {
    this.commander = new Commander(side, store, onChange, { messages: (m) => this.receive(m), reset: () => this.reset(), ready: () => this.mode !== 'mute' && this.brain.warm() }, ground);
  }

  get settings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.store.data.settings?.[this.side] };
  }
  private get mode() {
    return this.settings.mode;
  }
  private get notes(): string[] {
    return this.store.data.sessions[this.side]?.notes ?? [];
  }

  view(): CampView {
    this.expire();
    return { ...this.commander.view(), settings: this.settings, journal: this.journal, proposals: this.proposals, alerts: this.alerts, notes: this.notes, silence: this.silence(), thinking: this.thinking !== null };
  }

  configure(patch: Partial<Settings>): void {
    this.store.update((d) => {
      d.settings = { ...d.settings, [this.side]: { ...this.settings, ...patch } };
    });
    if (patch.mode === 'mute') this.silenceNow();
    this.onChange();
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
    const problem = planProblem({ state: state!, limits, ground }, p.plan);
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
    this.silenceNow();
    this.commander.stop();
  }

  /** Coupe tout de suite : ni appel en cours, ni réponse en attente, ni proposition. */
  private silenceNow(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.thinking?.abort();
    this.thinking = null;
    this.messages = [];
    this.directives = [];
    this.proposals = [];
  }

  /** Partie quittée ou équipe changée : rien ne doit suivre le bot de l'autre côté. Les alertes, elles, restent. */
  private reset(): void {
    this.silenceNow();
    this.journal = [];
    this.seen.clear();
    this.sends = [];
    this.warned.clear();
    this.store.update((d) => delete d.sessions[this.side]?.notes);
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
      const asked = m.channel === 'dm' || calls(m.body, callsign ?? nickname) || (m.channel === 'command' && /\?|^\s*(o[uù]|que|quoi|qui|quand|comment|combien|pourquoi|est-ce)\b/i.test(m.body));
      if (!asked || m.channel === 'staff' || age > OLD_QUESTION_MS || this.mode === 'mute') continue;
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
    const [replied, warned] = await Promise.all([reply, warn]);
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

  /* ---------- Décision ---------- */

  private schedule(ms: number): void {
    if (this.thinking) return;
    // Le premier message fixe l'échéance : une conversation nourrie ne la repousse pas sans fin.
    this.timer ??= setTimeout(() => {
      this.timer = null;
      void this.turn();
    }, Math.max(ms, this.restUntil - Date.now()));
  }

  private async turn(): Promise<void> {
    const request = { messages: this.messages.splice(0), directives: this.directives.splice(0) };
    this.commander.focus({ texts: [...request.directives, ...request.messages.map((m) => m.body)], from: this.whereIs(request.messages.at(-1)?.senderMembershipId ?? null) });
    const { state, summary, terrain } = this.commander.situation();
    if (!state || this.silence() || !(request.messages.length || request.directives.length)) return this.commander.focus(null);
    const mine = new AbortController();
    this.thinking = mine;
    this.onChange();
    try {
      const turns = buildTurns(state, this.settings, summary, this.notes, this.proposals.map((p) => p.plan.text), request, Date.now(), terrain.asked);
      for (let attempt = 1; attempt <= 2; attempt++) {
        const reply = await this.brain.ask(this.side, request.directives.length ? 2 : 1, turns, replySchema, mine.signal);
        if (mine.signal.aborted) return;
        this.log('decided', reply.reason);
        const refusals: string[] = [];
        for (const action of reply.actions) {
          const silence = this.silence();
          if (silence) return this.log('refused', `Rien n'est envoyé : ${silence}`);
          // Relu à chaque action : le terrain a pu changer pendant que le modèle réfléchissait.
          const now = this.commander.situation();
          if (!now.state) return;
          const result = planAction(action, { ...now, state: now.state });
          if ('refused' in result) {
            refusals.push(`${describe(action)} : ${result.refused}`);
            this.log('refused', refusals.at(-1)!);
          } else await this.execute(result.plan);
          if (mine.signal.aborted) return;
        }
        // Tout est refusé : le joueur attendrait pour rien. L'IA apprend pourquoi et a droit à un seul autre essai.
        if (refusals.length < reply.actions.length) return;
        turns.push({ role: 'user', content: `Vos actions viennent d'être refusées et rien n'est parti :\n${refusals.map((r) => `- ${r}`).join('\n')}\nRecommencez autrement, en répondant à ce qui est à traiter.` });
      }
    } catch (err) {
      if (mine.signal.aborted) return;
      if (!(err instanceof BrainError)) console.error(err);
      this.log('error', err instanceof BrainError ? err.message : 'Erreur interne : ce tour est abandonné.');
    } finally {
      if (this.thinking === mine) {
        this.thinking = null;
        this.commander.focus(null);
        this.restUntil = Date.now() + this.pace.restMs;
        this.onChange();
        if (this.messages.length || this.directives.length) this.schedule(this.pace.groupMs);
      }
    }
  }

  private whereIs(membershipId: string | null): LonLat | null {
    const p = this.commander.state?.live?.members.find((m) => m.membershipId === membershipId)?.position;
    return p ? [p.lon, p.lat] : null;
  }

  private async execute(plan: Plan): Promise<void> {
    if (!plan.path) {
      if (!plan.text) return;
      this.store.update((d) => {
        const s = d.sessions[this.side];
        if (s) s.notes = [...(s.notes ?? []), plan.text].slice(-MAX_NOTES);
      });
      return this.log('decided', `Note : ${plan.text}`);
    }
    if (plan.needsClick) {
      if (this.proposals.length >= MAX_PROPOSALS) return this.log('refused', `${plan.text} : trop de propositions attendent déjà`);
      this.proposals = [...this.proposals, { id: plan.id, at: new Date().toISOString(), plan }];
      return this.log('proposed', plan.text);
    }
    await this.send(plan);
  }

  private async send(plan: Plan): Promise<'sent' | 'refused' | 'offline'> {
    this.sends = this.sends.filter((t) => Date.now() - t < 60_000);
    if (this.sends.length >= MAX_SENDS_PER_MINUTE) {
      this.log('refused', `${plan.text} : trop d'envois en une minute`);
      return 'refused';
    }
    this.sends.push(Date.now());
    for (let attempt = 1; ; attempt++) {
      try {
        await this.commander.request(plan.path!, { method: plan.method, body: plan.body ?? undefined });
        this.log('sent', plan.text);
        return 'sent';
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        const offline = status === 0 || status >= 500;
        if (offline && attempt < 3) {
          await new Promise((r) => setTimeout(r, this.pace.retryMs));
          continue;
        }
        this.log(offline ? 'error' : 'refused', `${plan.text} : ${err instanceof Error ? err.message : 'envoi impossible'}`);
        return offline ? 'offline' : 'refused';
      }
    }
  }
}

/** Action refusée, en clair pour l'orga. */
function describe(a: Parameters<typeof planAction>[0]): string {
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
    default:
      return 'Note';
  }
}
