import type { Squads } from './squads';
import type { Standing } from './standing';
import type { Flag, LiveSnapshot, MapObject, Message, Order, PlayerProfile, RevealedMember, Zone } from '@bse/shared';
import type { LonLat } from '@web/objects/geometry';
import type { Chronicle } from './chronicle';
import type { ModeState } from './mode';
import type { Persona, Settings } from './profile';
import type { Report } from './reports';
import type { NightGear, Sky } from './sky';

/* Ce que le module garde de chaque camp, et ce qu'il montre à sa web app. Jamais de jeton ici. */

export const SIDES = ['A', 'B'] as const;
export type Side = (typeof SIDES)[number];

/** Ennemi vu par un drone de l'équipe : le serveur l'a donné à tout le camp. */
export type DroneContact = RevealedMember & { seenAt: string };

/** Tout ce que le serveur a laissé voir à ce camp. */
export interface CampState {
  profile: PlayerProfile;
  live: LiveSnapshot | null;
  objects: MapObject[];
  zones: Zone[];
  flags: Flag[];
  messages: Message[];
  orders: Order[];
  droneContacts: DroneContact[];
  /** Règles et score du mode de jeu, perks de l'équipe. */
  mode?: ModeState;
  /** Fatigue estimée de chaque joueur, en %, à l'heure du résumé. */
  fatigue?: Readonly<Record<string, number>>;
  /** Ce que des joueurs ont dit voir ou entendre, situé par le code. */
  reports?: readonly Report[];
  /** Lumière et temps qu'il fait sur la zone. */
  sky?: Sky | null;
  /** Matériel de nuit annoncé, par unité. */
  night?: NightGear;
  /** Rapport de chaque squad : son vrai effectif, au-delà de ceux qui ont l'application. */
  squads?: Squads;
  /** Ordres reçus, encore valables. */
  standing?: readonly Standing[];
}

/** Limites du terrain : la réunion de `areas`. Sans source, aucun lieu n'est donné. */
export interface Limits {
  source: 'playArea' | 'bounds' | 'combat' | null;
  areas: LonLat[][];
  /** Zone de MapLink choisie par l'orga pour ce commandant : il n'envoie personne en dehors. */
  combat?: { id: string; name: string; ring: LonLat[] } | null;
}

/** `lost` : le serveur ne reconnaît plus la session (bot retiré, partie effacée). */
export type Link = 'none' | 'connecting' | 'online' | 'offline' | 'lost';

export interface CampView {
  side: Side;
  link: Link;
  error: string | null;
  /** Écart entre l'heure du serveur, qui fait foi, et celle du PC (ms). */
  clockSkew: number;
  state: CampState | null;
  limits: Limits;
  summary: string;
  places: SpotView[];
  positions: SpotView[];
  settings: Settings;
  /** Fil du camp : reçu, décidé, proposé, envoyé, refusé et pourquoi. */
  journal: Entry[];
  proposals: Proposal[];
  alerts: Alert[];
  notes: string[];
  /** Mémoire de l'événement ; seuls les derniers faits sont montrés. */
  chronicle: Chronicle;
  /** Plan de mission en cours, ou null. */
  plan: string | null;
  /** Pourquoi il se tait en ce moment (pause, arrêt de jeu…), ou null. */
  silence: string | null;
  /** Urgence réelle à l'écran, dans un camp ou l'autre : ni initiative, ni ordre sans clic. */
  held: boolean;
  /** Salon Discord en service. `active` faux : réglé pour une autre partie ou une autre équipe, à confirmer. */
  discord: { active: boolean; channel: ChannelView | null };
  thinking: boolean;
}

/** Un envoi prêt pour MapLink, déjà contrôlé. `path` null : rien à envoyer (note, ou rien à faire). */
export interface Plan {
  id: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string | null;
  body: object | null;
  /** Le même envoi pour les autres joueurs concernés : un exemplaire privé chacun (`audience.ts`). */
  also?: Array<{ path: string; body: object | null }>;
  /** Pour l'orga. */
  text: string;
  /** Points à recontrôler à l'envoi ; `isPath` : le trait entre eux aussi. */
  points: LonLat[];
  isPath: boolean;
  /** Où des joueurs sont envoyés : ce sol aussi est recontrôlé (bâtiment refermé entre-temps). */
  goal: { at: LonLat; chosen: boolean } | null;
  /** Départ, pour montrer la proposition sur la carte. */
  from: LonLat | null;
  /** Objet du bot à déplacer ou retirer. */
  objectId: string | null;
  /** En mode Validation, attend le clic de l'orga. */
  needsClick: boolean;
}
export interface Proposal {
  id: string;
  at: string;
  plan: Plan;
}
export interface Entry {
  id: string;
  at: string;
  kind: 'received' | 'decided' | 'proposed' | 'sent' | 'refused' | 'alert' | 'error';
  text: string;
}
export interface Alert {
  id: string;
  at: string;
  from: string;
  text: string;
  /** L'orga a-t-il été prévenu dans MapLink ? null : pas encore, ou inutile. */
  warned: boolean | null;
}

/** Délai des dernières réponses d'un camp : attente de son tour, puis réflexion. */
export interface Delay {
  count: number;
  meanMs: number;
  worstMs: number;
  /** Part moyenne passée à attendre que l'IA soit libre. */
  waitMs: number;
}

export interface BrainView {
  delays: Record<Side, Delay | null>;
  up: boolean;
  model: string | null;
  models: string[];
  suggested: string;
  gpuGb: number | null;
  /** Durée du dernier appel, chargement du modèle compris. */
  lastMs: number | null;
  busy: boolean;
  error: string | null;
}

/** État de l'analyse du terrain, commune aux deux camps. */
export interface TerrainView {
  status: 'none' | 'loading' | 'ready' | 'error';
  error: string | null;
  /** Change quand `GET /api/terrain` est à relire. */
  version: number;
  fetchedAt: string | null;
  /** Aucune donnée IGN ici (hors de France). */
  reliefOnly: boolean;
  /** Bâtiments dans les limites, et ceux où l'on peut entrer. */
  buildings: number;
  open: number;
}
/** Lieu L ou position P, tel que l'IA le reçoit. */
export interface SpotView {
  ref: string;
  at: LonLat;
  text: string;
}

export interface DiscordView {
  hasToken: boolean;
  status: 'off' | 'connecting' | 'online' | 'offline' | 'error';
  error: string | null;
  botName: string | null;
  /** Pour le lien d'invitation du bot. */
  appId: string | null;
}
export interface ChannelView {
  name: string | null;
  server: string | null;
  /** Tout le serveur Discord peut le lire : l'adversaire y verrait les plans. */
  isPublic: boolean;
  error: string | null;
}

/** Météo de la zone, commune aux deux camps. */
export interface WeatherView {
  hasKey: boolean;
  error: string | null;
  /** Lumière et temps, en clair ; null tant qu'on ne sait pas où se joue la partie. */
  text: string | null;
}

export interface AppView {
  weather: WeatherView | null;
  discord: DiscordView | null;
  terrain: TerrainView | null;
  brain: BrainView;
  /** Profils enregistrés, par nom. */
  personas: Record<string, Persona>;
  emergencyWords: string[];
  api: string;
  camps: CampView[];
}
