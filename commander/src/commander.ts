import { io, type Socket } from 'socket.io-client';
import { brStateSchema, commandStateSchema, escortStateSchema, flagStateSchema, LEVEL, perkActivationSchema, perkGrantSchema, rushStateSchema, type ClientEvents, type Flag, type InvitePreview, type LiveSnapshot, type MapObject, type Message, type Order, type PlayerProfile, type ServerEvents, type Zone } from '@bse/shared';
import { z } from 'zod';
import { applyLiveEvent, type LiveEvent } from '@web/live/reducer';
import type { LonLat } from '@web/objects/geometry';
import { api, ApiError, inviteToken } from './api';
import { percent, walk, type Effort } from './fatigue';
import type { Report } from './reports';
import { limitsOf } from './limits';
import { brOut, escortEvents, NO_MODE, rushEvents, wonEvent, type ModeState } from './mode';
import type { CampState, CampView, Limits, Link, Side } from './protocol';
import { isEmergency } from './emergency';
import { contactEvent, flagEvent, hitEvent, type GameEvent } from './events';
import { DEFAULT_SETTINGS } from './profile';
import { emergencyWords, type SavedSession, type Store } from './store';
import { buildSummary, quote, Refs, type Summary } from './summary';
import type { Focus, Ground } from './terrain/ground';
import type { Weather } from './weather';

type LiveSocket = Socket<ServerEvents, ClientEvents>;

/** L'emprise n'a pas d'événement temps réel : le profil est relu régulièrement. */
const PROFILE_MS = 60_000;
const RETRY_MS = 5_000;
const TRACK_MS = 3 * 60_000;
const MAX_MESSAGES = 300;

const perksSchema = z.object({ grants: z.array(perkGrantSchema), activations: z.array(perkActivationSchema) });

const upsert = <T extends { id: string }>(list: readonly T[], item: T): T[] => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);
const without = <T extends { id: string }>(list: readonly T[], id: string): T[] => list.filter((x) => x.id !== id);

/** Ce que la liaison signale au reste du module. */
export interface Hooks {
  /** Messages nouveaux, en direct ou retrouvés après une coupure (le même peut venir deux fois). */
  messages: (list: readonly Message[]) => void;
  /** Événement du jeu auquel le commandant peut réagir de lui-même. */
  event: (e: GameEvent) => void;
  /** Ordres reçus, ou relus : à lui de trouver ceux qui l'attendent. */
  orders: () => void;
  /** Partie quittée ou équipe changée : tout ce qui en vient est à oublier. */
  reset: () => void;
  /** Partie lue en entier. */
  ready: () => void;
}
export type LinkView = Pick<CampView, 'side' | 'link' | 'error' | 'clockSkew' | 'state' | 'limits' | 'summary' | 'places' | 'positions'>;

/**
 * La liaison d'un commandant avec son camp : un joueur de niveau 2 parmi les autres (jamais une clé API), qui ne voit que ce que le
 * serveur laisse voir à son équipe. Tout son état est ici : deux instances ne partagent rien du jeu.
 */
export class Commander {
  private session: SavedSession | null = null;
  private socket: LiveSocket | null = null;
  private link: Link = 'none';
  private error: string | null = null;
  private skew = 0;
  private refs = new Refs();
  private track = new Map<string, Array<{ at: number; p: LonLat }>>();
  private efforts = new Map<string, Effort>();
  /** Signalements récents des joueurs, tenus par l'officier. */
  reports: Report[] = [];
  /** Dernière photo du temps réel : elle peut arriver avant le profil. */
  private snapshot: LiveSnapshot | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();
  /** Événements reçus pendant une relecture complète : rejoués après elle, sinon elle les effacerait. */
  private held: Array<() => void> | null = null;
  private generation = 0;
  /** Une lecture complète a déjà eu lieu : ce qui manque ensuite est nouveau. */
  private read = false;
  state: CampState | null = null;

  constructor(
    readonly side: Side,
    private readonly store: Store,
    private readonly onChange: () => void,
    private readonly hooks: Hooks,
    /** Le terrain vu de ce camp ; null tant que rien ne l'analyse (essais). */
    private readonly ground: Ground | null = null,
    readonly weather: Weather | null = null,
  ) {}

  /** Reprend la session gardée sur le disque. */
  resume(): void {
    const saved = this.store.data.sessions[this.side];
    if (!saved) return;
    this.efforts = new Map(Object.entries(saved.effort ?? {}).map(([id, e]) => [id, { ...e, p: null }]));
    this.open(saved);
  }

  /** Rejoint la partie par l'invitation de l'orga. `rival` : l'autre commandant, qui doit être de l'autre équipe. */
  async join(base: string, link: string, callsign: string, rival: PlayerProfile | null): Promise<void> {
    if (this.session) throw new ApiError(409, 'LINKED', 'Ce commandant est déjà dans une partie : quittez-la d\'abord.');
    const token = inviteToken(link);
    if (!token) throw new ApiError(400, 'VALIDATION', 'Lien d\'invitation non reconnu.');
    // Vérifié avant d'accepter : une invitation refusée ici ne laisse pas de joueur fantôme dans la partie.
    const preview = await api<InvitePreview>(base, `/invites/${token}/preview`);
    if (preview.level !== LEVEL.commander || preview.marshal || !preview.teamName) {
      throw new ApiError(400, 'VALIDATION', `Cette invitation est de grade « ${preview.rankLabel} » : il faut une invitation de grade Commandant, dans une équipe.`);
    }
    if (rival && preview.gameName !== rival.game.name) throw new ApiError(409, 'OTHER_GAME', 'L\'autre commandant est dans une autre partie.');
    if (rival && preview.teamName === rival.team?.name) throw new ApiError(409, 'SAME_TEAM', 'Cette équipe a déjà son commandant.');
    const res = await api<{ token: string; profile: PlayerProfile }>(base, `/invites/${token}/accept`, {
      method: 'POST',
      body: { nickname: `${callsign} (IA)`, callsign, individualRole: 'leader' },
    });
    const session = { api: base, token: res.token };
    // Deux parties ou deux équipes peuvent porter le même nom : seuls les identifiants tranchent.
    if (rival && (res.profile.game.id !== rival.game.id || res.profile.team?.id === rival.team?.id)) {
      await api(base, '/me/logout', { method: 'POST', token: res.token });
      throw new ApiError(409, 'OTHER_GAME', 'Cette invitation n\'est pas celle de l\'équipe adverse, dans la même partie.');
    }
    this.store.update((d) => {
      d.api = base;
      d.sessions[this.side] = session;
    });
    this.open(session, res.profile);
  }

  /** Quitte la partie : le serveur retire le bot de l'équipe. */
  async leave(): Promise<void> {
    if (this.session) {
      await api(this.session.api, '/me/logout', { method: 'POST', token: this.session.token }).catch((err: unknown) => {
        // Session déjà fermée par le serveur : il n'y a plus rien à quitter.
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
      });
    }
    this.forget('none', null);
  }

  /** Coupe la liaison sans quitter la partie (arrêt du programme). */
  stop(): void {
    this.generation++;
    this.held = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.socket?.close();
    this.socket = null;
  }

  get offline(): boolean {
    return this.link !== 'online';
  }
  get clockSkew(): number {
    return this.skew;
  }

  private get settings() {
    return { ...DEFAULT_SETTINGS, ...this.store.data.settings?.[this.side] };
  }

  get limits(): Limits {
    return limitsOf(this.state?.zones ?? [], this.state?.profile.game.bounds ?? null, this.settings.combatZoneId);
  }
  /** Garde la fatigue sur le disque : un redémarrage ne rend pas tout le monde frais. */
  saveEffort(): void {
    if (!this.efforts.size) return;
    this.store.update((d) => {
      const s = d.sessions[this.side];
      if (s) s.effort = Object.fromEntries([...this.efforts].map(([id, { at, km }]) => [id, { at, km }]));
    });
  }

  private heightAt(p: LonLat): number | null {
    const grid = this.ground?.grid;
    const i = grid?.index(p) ?? null;
    return i === null ? null : (grid!.surface.heights[i] ?? null);
  }

  /** Question en cours : les positions conseillées se calculent autour d'elle. null : tour fini. */
  focus(on: Focus | null): void {
    this.ground?.hold(on);
  }

  /** Situation du camp à cet instant, telle que l'IA la reçoit. Une urgence réelle n'y figure pas : elle regarde l'orga. */
  situation(now = Date.now()): { state: CampState | null; limits: Limits; refs: Refs; summary: string; places: Map<string, LonLat>; terrain: Summary['terrain']; ground: Ground | null } {
    const { refs, ground, limits } = this;
    const at = now + this.skew;
    const { usePerks } = this.settings;
    const state = this.state && { ...this.state, mode: this.state.mode && { ...this.state.mode, perks: usePerks ? this.state.mode.perks : (this.state.mode.perks && { grants: [], activations: this.state.mode.perks.activations }) }, fatigue: Object.fromEntries([...this.efforts].map(([id, e]) => [id, percent(e, at)])), reports: this.reports, standing: this.store.data.sessions[this.side]?.standing ?? [], sky: this.weather?.sky(at) ?? null, night: this.store.data.sessions[this.side]?.night ?? {}, squads: this.store.data.sessions[this.side]?.squads ?? {} };
    if (!state) return { state, limits, refs, summary: '', places: new Map(), terrain: { places: [], positions: [], asked: [], twins: new Map() }, ground };
    const words = emergencyWords(this.store.data);
    const style = (this.store.data.settings?.[this.side] ?? DEFAULT_SETTINGS).persona.style;
    const { text, places, terrain } = buildSummary({ ...state, messages: state.messages.filter((m) => !isEmergency(m.body, words)) }, limits, refs, this.track, at, ground && { on: ground, style });
    return { state, limits, refs, summary: text, places, terrain, ground };
  }

  view(): LinkView {
    const { limits, summary, terrain } = this.situation();
    return {
      side: this.side,
      link: this.link,
      error: this.error,
      clockSkew: this.skew,
      state: this.state,
      limits,
      summary,
      places: terrain.places,
      positions: terrain.positions,
    };
  }

  private forget(link: Link, error: string | null): void {
    this.stop();
    this.session = null;
    this.state = null;
    this.snapshot = null;
    this.refs = new Refs();
    this.track.clear();
    this.efforts.clear();
    this.hooks.reset();
    this.store.update((d) => delete d.sessions[this.side]);
    this.setLink(link, error);
  }

  private setLink(link: Link, error: string | null = null): void {
    this.link = link;
    this.error = error;
    this.onChange();
  }

  /** Écrit dans la partie avec la session du bot : le serveur contrôle à son tour. */
  request(path: string, init: { method: string; body?: unknown }): Promise<unknown> {
    return this.call(`/games/${this.state?.profile.game.id}/${path}`, init);
  }

  private call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    if (!this.session) throw new ApiError(401, 'UNAUTHENTICATED', 'Commandant hors partie.');
    return api<T>(this.session.api, path, { ...init, token: this.session.token });
  }

  private lost(): void {
    this.forget('lost', 'Le serveur ne reconnaît plus ce commandant : retiré de la partie, ou partie effacée. Il faut une nouvelle invitation.');
  }

  private open(session: SavedSession, profile?: PlayerProfile): void {
    this.stop();
    this.read = false;
    this.session = session;
    if (profile) this.reset(profile);
    this.setLink('connecting');
    const socket: LiveSocket = io(session.api, { path: '/realtime', auth: { token: session.token }, transports: ['websocket'], reconnectionDelayMax: 10_000, forceNew: true });
    this.socket = socket;
    this.timers.add(setInterval(() => void this.readProfile(), PROFILE_MS));

    socket.on('hello', ({ serverTime }) => (this.skew = Date.parse(serverTime) - Date.now()));
    // La photo arrive une fois le bot inscrit dans ses rooms : rien de ce qui suit ne peut se perdre.
    socket.on('snapshot', (snapshot) => {
      this.live({ type: 'snapshot', snapshot });
      void this.refresh();
    });
    socket.on('disconnect', (reason) => {
      if (this.socket !== socket) return;
      this.setLink('offline', 'Liaison coupée, nouvel essai en cours.');
      // Coupure voulue par le serveur (équipe ou grade changé, bot retiré) : Socket.IO ne revient pas de lui-même.
      if (reason === 'io server disconnect') this.reconnect();
    });
    socket.on('connect_error', (err) => {
      if (this.socket !== socket) return;
      if (err.message === 'UNAUTHENTICATED') this.lost();
      else this.setLink('offline', 'Serveur MapLink injoignable, nouvel essai en cours.');
    });

    const live = (e: LiveEvent) => this.live(e);
    const me = () => this.state?.profile.membershipId ?? '';
    const raise = (e: GameEvent | null) => e && this.state && this.hooks.event(e);
    socket.on('member:position', (p) => {
      const list = this.track.get(p.membershipId) ?? [];
      const at = Date.parse(p.position.recordedAt);
      this.track.set(p.membershipId, [...list.filter((t) => at - t.at <= TRACK_MS), { at, p: [p.position.lon, p.position.lat] }]);
      const m = this.snapshot?.members.find((x) => x.membershipId === p.membershipId);
      if (m) this.efforts.set(p.membershipId, walk(this.efforts.get(p.membershipId), at, [p.position.lon, p.position.lat], { heightAt: (q) => this.heightAt(q), role: m.individualRole, accuracy: p.position.accuracy, playing: this.snapshot?.gameStatus === 'running' }));
      live({ type: 'position', ...p });
    });
    socket.on('member:status', (p) => {
      raise(hitEvent(this.state?.live ?? null, p.membershipId, p.status, me()));
      live({ type: 'status', ...p });
      this.bowOut();
    });
    socket.on('member:presence', (p) => live({ type: 'presence', ...p }));
    socket.on('member:joined', (member) => live({ type: 'upsert', member }));
    socket.on('member:updated', (member) => live({ type: 'upsert', member }));
    socket.on('member:removed', (p) => {
      this.track.delete(p.membershipId);
      this.efforts.delete(p.membershipId);
      live({ type: 'removed', ...p });
    });
    socket.on('units:changed', (p) => live({ type: 'units', ...p }));
    socket.on('game:features', (p) => live({ type: 'features', disabled: p.disabledFeatures }));
    socket.on('game:status', ({ status }) => {
      live({ type: 'gameStatus', status });
      // Le serveur clôt les arrêts de jeu à tout changement de statut, sans renvoyer l'ordre (D142).
      this.change((s) => ({ orders: s.orders.map((o) => (o.kind === 'stop' ? { ...o, kind: 'stopEnded' as const } : o)) }));
    });

    socket.on('object:upserted', (o) => {
      const before = this.state?.objects.find((x) => x.id === o.id);
      this.change((s) => ({ objects: upsert(s.objects, o) }));
      raise(contactEvent(o, before, me()));
    });
    socket.on('object:removed', ({ id }) => this.change((s) => ({ objects: without(s.objects, id) })));
    socket.on('zone:upserted', (z) => this.change((s) => ({ zones: upsert(s.zones, z) })));
    socket.on('zone:removed', ({ id }) => this.change((s) => ({ zones: without(s.zones, id) })));
    socket.on('flag:upserted', (f) => {
      raise(flagEvent(f, this.state?.flags.find((x) => x.id === f.id), this.state?.profile.team?.id ?? null));
      this.change((s) => ({ flags: upsert(s.flags, f) }));
    });
    socket.on('flag:alarm', (a) => raise({ key: `alarm:${a.flagId}`, text: `Alarme : un ennemi approche du drapeau ${quote(a.flagName)}` }));
    socket.on('zone:alert', (a) => raise({ key: `zone:${a.zoneId}:${a.event}`, text: `Alerte de zone${a.zoneName ? ` ${quote(a.zoneName)}` : ''} : ${quote(a.message)}` }));
    socket.on('flag:removed', ({ id }) => this.change((s) => ({ flags: without(s.flags, id) })));
    socket.on('flags:changed', () => void this.refresh());
    socket.on('escort:changed', () => void this.readMode());
    socket.on('command:changed', () => void this.readMode());
    socket.on('perk:grants', () => void this.readMode());
    const team = () => this.state?.profile.team?.id;
    socket.on('flag:capture', (c) => {
      const f = this.state?.flags.find((x) => x.id === c.flagId);
      const known = this.state?.mode?.flags?.captures.some((x) => x.flagId === c.flagId && x.startedAt === c.startedAt);
      if (f && !known && c.teamId !== team()) raise({ key: `capture:${c.flagId}:${c.startedAt}`, text: `L'ennemi est en train de prendre le drapeau ${quote(f.name)} : il lui faut ${Math.round((c.durationMs - c.progressMs) / 1000)} s, un des nôtres dans la zone du drapeau l'arrête` });
      this.mode((m) => ({ flags: m.flags && { ...m.flags, captures: [...m.flags.captures.filter((x) => x.flagId !== c.flagId), c] } }));
    });
    socket.on('flag:captureEnded', (c) => this.mode((m) => ({ flags: m.flags && { ...m.flags, captures: m.flags.captures.filter((x) => x.flagId !== c.flagId) } })));
    /** Comparé à l'état d'avant, puis retenu. */
    const told = (events: (s: CampState) => GameEvent[], patch: (m: ModeState) => Partial<ModeState>) => {
      for (const e of this.state ? events(this.state) : []) raise(e);
      this.mode(patch);
    };
    socket.on('score:update', (score) => told((s) => wonEvent(s, s.mode?.flags?.score.victory, score.victory), (m) => ({ flags: m.flags && { ...m.flags, score } })));
    socket.on('rush:update', (rush) => told((s) => [...rushEvents(s, rush), ...wonEvent(s, s.mode?.rush?.victory, rush.victory)], () => ({ rush })));
    socket.on('escort:update', (escort) => told((s) => [...escortEvents(s, escort), ...wonEvent(s, s.mode?.escort?.victory, escort.victory)], () => ({ escort })));
    socket.on('br:update', (br) => {
      told((s) => wonEvent(s, s.mode?.br?.victory, br.victory), () => ({ br }));
      this.bowOut();
    });
    socket.on('command:update', ({ teamId, points }) => this.mode((m) => ({ command: m.command && { ...m.command, balances: [...m.command.balances.filter((b) => b.teamId !== teamId), { teamId, points }] } })));
    socket.on('perk:upserted', (a) => this.mode((m) => ({ perks: m.perks && { ...m.perks, activations: upsert(m.perks.activations, a) } })));
    // Sans cette écoute, une alarme achetée ne servirait à rien.
    socket.on('flag:alarm', ({ flagId, flagName, count }) => raise({ key: `alarm:${flagId}`, text: `Alarme : ${count} ennemi${count > 1 ? 's' : ''} près de votre drapeau ${quote(flagName)}`, ...(flagId ? { flagId } : {}) }));
    socket.on('perk:jammed', () => raise({ key: 'jammed', text: 'Votre perk en cours est brouillé par l\'ennemi' }));
    socket.on('perk:intercept', ({ body, at }) => raise({ key: `intercept:${at}`, text: `Interception radio, message ennemi capté : ${quote(body)}` }));
    socket.on('message:new', (m) => {
      this.change((s) => ({ messages: upsert(s.messages, m).slice(-MAX_MESSAGES) }));
      this.hooks.messages([m]);
    });
    socket.on('order:new', (o) => {
      this.change((s) => ({ orders: upsert(s.orders, o) }));
      this.acknowledgeStops([o]);
      this.hooks.orders();
    });
    socket.on('order:ack', ({ orderId, membershipId, ackAt }) =>
      this.change((s) => ({ orders: s.orders.map((o) => (o.id === orderId ? { ...o, recipients: o.recipients.map((r) => (r.membershipId === membershipId ? { ...r, ackAt } : r)) } : o)) })),
    );
    socket.on('perk:reveal', ({ activationId, members }) => {
      const eye = this.state?.mode?.perks?.activations.find((a) => a.id === activationId)?.perkId === 'satellite' ? 'satellite' : 'drone';
      if (members.length) raise({ key: 'drone', text: `Votre ${eye} voit ${members.length} ennemi${members.length > 1 ? 's' : ''}` });
      this.change((s) => {
        const seenAt = new Date(Date.now() + this.skew).toISOString();
        const ids = new Set(members.map((m) => m.membershipId));
        return { droneContacts: [...s.droneContacts.filter((c) => !ids.has(c.membershipId)), ...members.map((m) => ({ ...m, seenAt }))] };
      });
    });
  }

  private reset(profile: PlayerProfile): void {
    this.state = { profile, live: null, objects: [], zones: [], flags: [], messages: [], orders: [], droneContacts: [] };
  }

  private live(e: LiveEvent): void {
    this.snapshot = applyLiveEvent(this.snapshot, e);
    if (this.state) this.state = { ...this.state, live: this.snapshot };
    this.onChange();
  }

  private change(patch: (s: CampState) => Partial<CampState>): void {
    const apply = () => {
      if (this.state) this.state = { ...this.state, ...patch(this.state) };
    };
    if (this.held) this.held.push(apply);
    else apply();
    this.onChange();
  }

  /** Relit tout ce que le temps réel ne renvoie pas à la reconnexion. */
  private async refresh(): Promise<void> {
    const generation = ++this.generation;
    this.held ??= [];
    try {
      const profile = await this.call<PlayerProfile>('/me');
      const path = `/games/${profile.game.id}`;
      const [zones, objects, flags, messages, orders] = await Promise.all([
        this.call<Zone[]>(`${path}/zones`),
        this.call<MapObject[]>(`${path}/objects`),
        this.call<Flag[]>(`${path}/flags`),
        this.call<Message[]>(`${path}/messages`),
        this.call<Order[]>(`${path}/orders`),
      ]);
      if (generation !== this.generation) return;
      // Changé d'équipe par l'orga : rien de l'ancienne ne doit rester, ni contacts, ni traces.
      const sameTeam = this.state?.profile.team?.id === profile.team?.id;
      const known = this.read && sameTeam ? new Set(this.state?.messages.map((m) => m.id)) : null;
      if (!sameTeam) {
        if (this.read) {
          this.hooks.reset();
          this.efforts.clear();
        }
        this.refs = new Refs();
        this.track.clear();
      }
      this.state = { profile, live: this.snapshot, zones, objects, flags, messages, orders, droneContacts: sameTeam ? (this.state?.droneContacts ?? []) : [], mode: sameTeam ? this.state?.mode : undefined };
      this.flush();
      this.read = true;
      void this.readMode();
      this.acknowledgeStops(this.state.orders);
      const fit = profile.level === LEVEL.commander && profile.team !== null;
      this.setLink('online', fit ? null : 'Ce joueur n\'est plus Commandant d\'une équipe : ses ordres seront refusés. Rendez-lui son grade dans la console.');
      // Écrits pendant une coupure : une urgence ne doit pas y passer inaperçue. À l'arrivée, l'historique ne compte pas.
      if (known) this.hooks.messages(messages.filter((m) => !known.has(m.id)));
      this.hooks.ready();
      this.hooks.orders();
    } catch (err) {
      if (generation !== this.generation) return;
      this.flush();
      if (err instanceof ApiError && err.status === 401) return this.lost();
      this.setLink('offline', err instanceof Error ? err.message : 'Lecture de la partie impossible.');
      this.later(() => void this.refresh());
    }
  }

  private flush(): void {
    const held = this.held ?? [];
    this.held = null;
    for (const apply of held) apply();
  }

  private later(run: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, RETRY_MS);
    this.timers.add(timer);
  }

  private reconnect(): void {
    const socket = this.socket;
    this.call('/me').then(
      () => this.socket === socket && socket?.connect(),
      (err: unknown) => {
        if (this.socket !== socket) return;
        if (err instanceof ApiError && err.status === 401) this.lost();
        else this.later(() => this.reconnect());
      },
    );
  }

  private async readProfile(): Promise<void> {
    const session = this.session;
    // Une coupure n'a rien de grave ici : la liaison temps réel la signale déjà.
    const profile = await this.call<PlayerProfile>('/me').catch(() => null);
    if (!profile || this.session !== session) return;
    // Équipe changée : tout est à relire, pas seulement le profil.
    if (profile.team?.id !== this.state?.profile.team?.id) void this.refresh();
    else {
      this.change(() => ({ profile }));
      void this.readMode();
    }
  }

  private mode(patch: (m: ModeState) => Partial<ModeState>): void {
    this.change((s) => ({ mode: { ...(s.mode ?? NO_MODE), ...patch(s.mode ?? NO_MODE) } }));
  }

  /** Règles, score et perks. Une lecture ratée garde ce qu'on savait. */
  private async readMode(): Promise<void> {
    const { session, state } = this;
    if (!state) return;
    const read = async <T>(what: string, schema: z.ZodType<T>): Promise<T | null | undefined> => {
      try {
        const got = schema.safeParse(await this.call(`/games/${state.profile.game.id}/${what}`));
        return got.success ? got.data : null;
      } catch {
        return undefined;
      }
    };
    const [flags, rush, escort, br, perks, command] = await Promise.all([
      read('flag-state', flagStateSchema), read('rush-state', rushStateSchema), read('escort-state', escortStateSchema), read('br-state', brStateSchema), read('perks', perksSchema), read('command', commandStateSchema),
    ]);
    if (this.session !== session || this.state?.profile.team?.id !== state.profile.team?.id) return;
    this.mode(() => Object.fromEntries(Object.entries({ flags, rush, escort, br, perks, command }).filter(([, v]) => v !== undefined)));
    this.bowOut();
  }

  /** Battle Royale : tous ses hommes éliminés, le bot se déclare hors jeu, sinon son équipe resterait en lice. */
  private bowOut(): void {
    if (this.state && brOut(this.state)) this.socket?.emit('status', { status: 'out' });
  }

  private acking = new Set<string>();
  /** Un arrêt de jeu s'adresse aussi au bot : sans accusé, l'orga le croirait non prévenu. */
  private acknowledgeStops(orders: readonly Order[]): void {
    const me = this.state?.profile.membershipId;
    for (const o of orders) {
      if (o.kind === 'stop' && o.recipients.some((r) => r.membershipId === me && !r.ackAt)) this.acknowledge(o);
    }
  }
  /** L'émetteur voit « reçu » dans MapLink. En cas d'échec, l'ordre reste à accuser : relu à la prochaine reconnexion ou au prochain tour de garde. */
  acknowledge(o: Order): void {
    const me = this.state?.profile.membershipId;
    if (this.acking.has(o.id)) return;
    this.acking.add(o.id);
    this.call(`/games/${o.gameId}/orders/${o.id}/ack`, { method: 'POST' })
      .then(() => this.change((s) => ({ orders: s.orders.map((x) => (x.id === o.id ? { ...x, recipients: x.recipients.map((r) => (r.membershipId === me ? { ...r, ackAt: r.ackAt ?? new Date(Date.now() + this.skew).toISOString() } : r)) } : x)) })))
      .catch(() => undefined)
      .finally(() => this.acking.delete(o.id));
  }
}
