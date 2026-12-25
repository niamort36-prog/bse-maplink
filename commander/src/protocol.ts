import type { Flag, LiveSnapshot, MapObject, Message, Order, PlayerProfile, RevealedMember, Zone } from '@bse/shared';
import type { LonLat } from '@web/objects/geometry';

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
}

/** Limites du terrain : la réunion de `areas`. Sans source, aucun lieu n'est donné. */
export interface Limits {
  source: 'playArea' | 'bounds' | null;
  areas: LonLat[][];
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
}
export interface AppView {
  api: string;
  camps: CampView[];
}
