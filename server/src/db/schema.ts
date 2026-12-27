import {
  boolean,
  customType,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { GAME_STATUSES, type MissionIcon, type MissionLaunch, type MissionPhase, type MissionReport, type Order } from '@bse/shared';
import { geometry } from './geometry.js';

/*
 * Schéma de base (§8). Les tables des phases suivantes (objets de carte,
 * zones, perks, chat…) arrivent avec leur phase, par migration.
 *
 * Conventions : UUID partout, horodatage serveur (timestamptz) faisant foi,
 * `external_refs` sur les entités principales pour lier d'autres apps (§10).
 */

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const externalRefs = () => jsonb('external_refs').$type<Record<string, string>>().notNull().default({});

export const accountRole = pgEnum('account_role', ['superadmin', 'orga']);
export const gameStatus = pgEnum('game_status', GAME_STATUSES);
export const playerStatus = pgEnum('player_status', ['alive', 'hit', 'medic', 'out']);

/** Comptes avec mot de passe : orgas et super-admin. Les joueurs n'en ont pas (§4.1). */
export const accounts = pgTable('accounts', {
  id: id(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  displayName: text('display_name').notNull(),
  role: accountRole('role').notNull().default('orga'),
  createdAt: createdAt(),
});

export const games = pgTable('games', {
  id: id(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  logoUrl: text('logo_url'),
  status: gameStatus('status').notNull().default('draft'),
  timezone: text('timezone').notNull().default('Europe/Paris'),
  startsAt: timestamp('starts_at', { withTimezone: true }),
  endsAt: timestamp('ends_at', { withTimezone: true }),
  /** Emprise du terrain (§3.1). */
  bounds: geometry('bounds', 'Polygon'),
  defaultBasemap: text('default_basemap').notNull().default('ign-plan'),
  /** Paramètres libres (seuil d'agrégation, fréquence GPS…), validés par zod. */
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  /** Durée de conservation de l'historique après la partie, en jours (§9). */
  retentionDays: integer('retention_days').notNull().default(90),
  /** Fin de la partie (passage à « terminée », ou archivage d'une partie jamais jouée) : départ de la conservation (§9). */
  endedAt: timestamp('ended_at', { withTimezone: true }),
  /** Null pour une sortie rapide (D59), créée sans compte, ou si le compte a été supprimé (D108). */
  createdBy: uuid('created_by').references(() => accounts.id, { onDelete: 'set null' }),
  /** `standard` (console), `quick` (sortie rapide depuis la carte, D59) ou `sandbox` (D125). */
  kind: text('kind').notNull().default('standard'),
  /** Sandbox ouvert depuis une partie (D126) : effacé avec elle. */
  parentGameId: uuid('parent_game_id').references((): AnyPgColumn => games.id, { onDelete: 'cascade' }),
  /** Sortie rapide : effacée entièrement passé ce moment. */
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  externalRefs: externalRefs(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('games_parent_idx').on(t.parentGameId)]);

/** Orgas d'une partie : le créateur, plus ceux ajoutés par un QR « orga » (§3.6). */
export const gameOrgas = pgTable(
  'game_orgas',
  {
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.accountId] })],
);

export const teams = pgTable('teams', {
  id: id(),
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** Couleur orga : n'apparaît que dans la console (§4.3). */
  color: text('color').notNull().default('#A48323'),
  logoUrl: text('logo_url'),
  /** Code SIDC milsymbol par défaut des membres. */
  defaultSidc: text('default_sidc'),
  /** Clé du maillage Meshtastic de l'équipe (D73), 16 octets en base64, créée à la première demande. */
  meshKey: text('mesh_key'),
  externalRefs: externalRefs(),
  createdAt: createdAt(),
});

/** Grades configurables par partie (§2). Le niveau porte les droits. */
export const ranks = pgTable(
  'ranks',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    level: integer('level').notNull(),
    label: text('label').notNull(),
  },
  (t) => [
    uniqueIndex('ranks_game_level_uq').on(t.gameId, t.level),
    check('ranks_level_range', sql`${t.level} between 2 and 5`),
  ],
);

/** Nœuds de l'arbre ORBAT (§4.9) : section, escouade… */
export const units = pgTable('units', {
  id: id(),
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
  parentId: uuid('parent_id').references((): AnyPgColumn => units.id, { onDelete: 'set null' }),
  kind: text('kind').notNull().default('squad'),
  name: text('name').notNull(),
  sidc: text('sidc'),
  /** Symbole APP-6D choisi dans UNIT_SYMBOLS (§4.9). */
  symbol: text('symbol').notNull().default('infantry'),
  radioFrequency: text('radio_frequency'),
  color: text('color'),
  leaderMembershipId: uuid('leader_membership_id'),
  externalRefs: externalRefs(),
  createdAt: createdAt(),
});

/** Joueur sans compte (§4.1). `accountId` est réservé aux comptes joueurs futurs. */
export const players = pgTable('players', {
  id: id(),
  accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'set null' }),
  nickname: text('nickname').notNull(),
  callsign: text('callsign'),
  /** Rôle individuel : fusilier, médic, sniper… */
  individualRole: text('individual_role').notNull().default('rifleman'),
  sidc: text('sidc'),
  externalRefs: externalRefs(),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    playerId: uuid('player_id').notNull().references(() => players.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    level: integer('level').notNull().default(5),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    status: playerStatus('status').notNull().default('alive'),
    /** Retiré par l'orga (§3.7) : la session est révoquée, l'historique reste. */
    removedAt: timestamp('removed_at', { withTimezone: true }),
    /**
     * Marshall (arbitre, D93) : sans équipe, vue omnisciente, canal « Staff » avec les
     * orgas, sans accès à la console. `marshalVisible` : sa position est montrée à tous.
     */
    marshal: boolean('marshal').notNull().default(false),
    marshalVisible: boolean('marshal_visible').notNull().default(false),
    joinedAt: createdAt(),
  },
  (t) => [
    uniqueIndex('memberships_game_player_uq').on(t.gameId, t.playerId),
    index('memberships_team_idx').on(t.teamId),
  ],
);

/**
 * Invitations (§3.6). Le jeton est opaque ; on n'en stocke que le hachage.
 * `level = 1` désigne une invitation « orga ».
 */
export const invites = pgTable(
  'invites',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'cascade' }),
    level: integer('level').notNull(),
    /** Invitation Marshall (D93) : émise par l'orga seulement, sans équipe. */
    marshal: boolean('marshal').notNull().default(false),
    tokenHash: text('token_hash').notNull(),
    /** Jeton chiffré (AES-GCM) : permet de réafficher le QR, illisible sans INVITE_SECRET. */
    tokenCiphertext: text('token_ciphertext').notNull(),
    createdByAccountId: uuid('created_by_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    createdByMembershipId: uuid('created_by_membership_id').references(() => memberships.id),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    maxUses: integer('max_uses'),
    uses: integer('uses').notNull().default(0),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('invites_token_hash_uq').on(t.tokenHash)],
);

/** Sessions opaques : seul le SHA-256 du jeton est stocké (DECISIONS D4). */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tokenHash: text('token_hash').notNull(),
    accountId: uuid('account_id').references(() => accounts.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').references(() => memberships.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    check('sessions_one_owner', sql`num_nonnulls(${t.accountId}, ${t.membershipId}) = 1`),
  ],
);

/** Appareil à prévenir app fermée (D144) : un par session, effacé avec elle. */
export const pushDevices = pgTable('push_devices', {
  sessionId: uuid('session_id')
    .primaryKey()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  platform: text('platform').$type<'web' | 'android' | 'ios'>().notNull(),
  /** Jeton Firebase ou Apple, ou adresse d'envoi du navigateur. */
  token: text('token').notNull(),
  keys: jsonb('keys').$type<{ p256dh: string; auth: string }>(),
  /** Joueurs bloqués sur cet appareil (D108). */
  blocked: jsonb('blocked').$type<string[]>().notNull().default([]),
});

/** Dernière position connue par membre (§7 temps réel). */
export const positions = pgTable('positions', {
  membershipId: uuid('membership_id')
    .primaryKey()
    .references(() => memberships.id, { onDelete: 'cascade' }),
  gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
  point: geometry('point', 'Point').notNull(),
  accuracy: real('accuracy'),
  heading: real('heading'),
  speed: real('speed'),
  recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Historique complet, base du replay (§3.8). Index temporel par partie. */
export const positionHistory = pgTable(
  'position_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').notNull().references(() => memberships.id, { onDelete: 'cascade' }),
    lon: doublePrecision('lon').notNull(),
    lat: doublePrecision('lat').notNull(),
    accuracy: real('accuracy'),
    heading: real('heading'),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    /** Point relevé hors ligne et envoyé au retour du réseau : heure estimée par l'appareil (D45). */
    offline: boolean('offline').notNull().default(false),
  },
  (t) => [
    index('position_history_game_time_idx').on(t.gameId, t.recordedAt),
    index('position_history_member_time_idx').on(t.membershipId, t.recordedAt),
  ],
);

/** Journal d'événements (§3.7, §3.8) : tout ce que le replay rejoue. */
export const eventLog = pgTable(
  'event_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
    /** Équipes autorisées à voir l'événement ; null = orga seulement. */
    visibleToTeamIds: uuid('visible_to_team_ids').array(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    isKeyEvent: boolean('is_key_event').notNull().default(false),
  },
  (t) => [index('event_log_game_time_idx').on(t.gameId, t.occurredAt)],
);

/**
 * Marqueurs et dessins (§4.5, §4.6). L'id vient du client (file hors ligne
 * idempotente). Suppression douce : le replay doit revoir l'objet disparaître.
 */
export const mapObjects = pgTable(
  'map_objects',
  {
    id: uuid('id').primaryKey(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    geometry: geometry('geometry', 'Geometry').notNull(),
    style: jsonb('style').$type<Record<string, unknown>>().notNull().default({}),
    label: text('label').notNull().default(''),
    comment: text('comment').notNull().default(''),
    shareScope: text('share_scope').notNull().default('team'),
    /** Équipe et unité du propriétaire au moment de la pose. */
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    recipientMembershipId: uuid('recipient_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    ownerMembershipId: uuid('owner_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    ownerAccountId: uuid('owner_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('map_objects_game_idx').on(t.gameId)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Photos posées sur la carte (D64). L'image est réduite par l'appareil ; on garde
 * aussi la vignette affichée sur la carte. Visible de qui voit un objet qui la porte.
 */
export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    uploaderMembershipId: uuid('uploader_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    uploaderAccountId: uuid('uploader_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    mime: text('mime').notNull(),
    full: bytea('full').notNull(),
    thumb: bytea('thumb').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('photos_game_idx').on(t.gameId)],
);

/**
 * Drones reliés à une équipe (D65) : position envoyée par la radiocommande
 * (DJI Pilot 2) et vidéo en direct poussée en RTMP sur la clé de diffusion.
 */
export const drones = pgTable(
  'drones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    ownerMembershipId: uuid('owner_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    brand: text('brand').notNull(),
    /** Chemin de diffusion RTMP : secret, seul le pilote le connaît. */
    streamKey: text('stream_key').notNull(),
    pairCodeHash: text('pair_code_hash'),
    pairCodeExpiresAt: timestamp('pair_code_expires_at', { withTimezone: true }),
    /** Mot de passe MQTT de la radiocommande appairée (haché). */
    linkSecretHash: text('link_secret_hash'),
    lon: doublePrecision('lon'),
    lat: doublePrecision('lat'),
    altitude: real('altitude'),
    heading: real('heading'),
    seenAt: timestamp('seen_at', { withTimezone: true }),
    videoLive: boolean('video_live').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('drones_game_idx').on(t.gameId), uniqueIndex('drones_stream_key_uq').on(t.streamKey)],
);

/** Chaque version d'un objet (§4.5 : garder l'historique ; §3.8 : replay). */
export const mapObjectHistory = pgTable(
  'map_object_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    objectId: uuid('object_id').notNull(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    actorMembershipId: uuid('actor_membership_id'),
    actorAccountId: uuid('actor_account_id'),
    snapshot: jsonb('snapshot').$type<Record<string, unknown>>().notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('map_object_history_game_time_idx').on(t.gameId, t.at)],
);

/** Chat (§4.8). L'id vient du client (file hors ligne idempotente). */
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull(),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    recipientMembershipId: uuid('recipient_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    senderMembershipId: uuid('sender_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    senderAccountId: uuid('sender_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    senderName: text('sender_name').notNull(),
    body: text('body').notNull(),
    lon: doublePrecision('lon'),
    lat: doublePrecision('lat'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('messages_game_time_idx').on(t.gameId, t.createdAt)],
);

export const messageReads = pgTable(
  'message_reads',
  {
    messageId: uuid('message_id').notNull().references(() => messages.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').notNull().references(() => memberships.id, { onDelete: 'cascade' }),
    readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.membershipId] })],
);

/** Ordres hiérarchiques (§4.9) ; destinataires figés à l'émission. */
export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    /** null : toute la partie (arrêt de jeu, D142). */
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<Order['kind']>().notNull().default('order'),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    /** Discussion où l'ordre a été donné (D122) ; null : nœud de l'arbre. */
    channel: text('channel'),
    senderMembershipId: uuid('sender_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    senderAccountId: uuid('sender_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    senderName: text('sender_name').notNull(),
    body: text('body').notNull(),
    lon: doublePrecision('lon'),
    lat: doublePrecision('lat'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('orders_game_time_idx').on(t.gameId, t.createdAt)],
);

export const orderRecipients = pgTable(
  'order_recipients',
  {
    orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').notNull().references(() => memberships.id, { onDelete: 'cascade' }),
    ackAt: timestamp('ack_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.orderId, t.membershipId] })],
);

/**
 * Zones et géofences (§3.3), posées par l'orga. Style, visibilité et
 * déclencheurs en JSON validé par @bse/shared/zones. Suppression douce
 * (replay). Chaque version est aussi notée au journal (event_log).
 */
export const zones = pgTable(
  'zones',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    shape: text('shape').notNull(),
    type: text('type').notNull().default('visual'),
    geometry: geometry('geometry', 'Geometry').notNull(),
    style: jsonb('style').$type<Record<string, unknown>>().notNull().default({}),
    visibility: jsonb('visibility').$type<Record<string, unknown>>().notNull().default({}),
    triggers: jsonb('triggers').$type<Array<Record<string, unknown>>>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('zones_game_idx').on(t.gameId)],
);

/**
 * QR de drapeaux (D71) : appartiennent au compte de l'orga, pas à une partie,
 * pour resservir d'une partie à l'autre. Le code est ce qu'encode le QR.
 */
export const flagTags = pgTable(
  'flag_tags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    code: text('code').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('flag_tags_account_idx').on(t.accountId)],
);

/** Drapeaux du mode « capture » (D71). Chaque version est notée au journal (replay). */
export const flags = pgTable(
  'flags',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    lon: doublePrecision('lon').notNull(),
    lat: doublePrecision('lat').notNull(),
    ownerTeamId: uuid('owner_team_id').references(() => teams.id, { onDelete: 'set null' }),
    orgaLocked: boolean('orga_locked').notNull().default(false),
    /** Conditions communes ; `byTeam` (D75) : celles propres à une équipe, absentes des anciennes lignes. */
    prerequisites: jsonb('prerequisites')
      .$type<{ flagIds: string[]; mode: 'all' | 'any'; byTeam?: Record<string, { flagIds: string[]; mode: 'all' | 'any' }> }>()
      .notNull()
      .default({ flagIds: [], mode: 'all' }),
    tagId: uuid('tag_id').references(() => flagTags.id, { onDelete: 'set null' }),
    /** Valeur pour le score (D76), utilisée si l'orga l'active. */
    value: integer('value').notNull().default(1),
    capturedAt: timestamp('captured_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('flags_game_idx').on(t.gameId), uniqueIndex('flags_game_tag_idx').on(t.gameId, t.tagId)],
);

/** Score de chaque équipe en capture de drapeaux (D76), tenu par le serveur. */
export const flagScores = pgTable(
  'flag_scores',
  {
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    points: doublePrecision('points').notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.teamId] })],
);

/** Mortiers de BravoSierraMortar (D79) : dernière position lue, par partie et mortier BSM. */
export const mortarPositions = pgTable(
  'mortar_positions',
  {
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    bsmTeam: text('bsm_team').notNull(),
    lon: doublePrecision('lon').notNull(),
    lat: doublePrecision('lat').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.bsmTeam] })],
);

/** Tirs lus dans BravoSierraMortar (D79) ; `resolvedAt` : impact traité (alertes envoyées). */
export const mortarShots = pgTable(
  'mortar_shots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    /** Clé du tir dans la base de BSM : un tir n'est lu qu'une fois. */
    bsmKey: text('bsm_key').notNull(),
    bsmTeam: text('bsm_team').notNull(),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    startLon: doublePrecision('start_lon').notNull(),
    startLat: doublePrecision('start_lat').notNull(),
    endLon: doublePrecision('end_lon').notNull(),
    endLat: doublePrecision('end_lat').notNull(),
    radius: doublePrecision('radius').notNull(),
    /** Obus (D171) : explosif, fumigène (ne touche personne) ou spécial (zone qui dure). */
    kind: text('kind').notNull().default('he'),
    /** Bout de la traînée d'un nuage poussé par le vent. */
    tailLon: doublePrecision('tail_lon'),
    tailLat: doublePrecision('tail_lat'),
    /** Fin de la zone d'effet d'un obus spécial. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    delaySec: integer('delay_sec'),
    by: text('by'),
    impactAt: timestamp('impact_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    /** Joueurs touchés ; null = tir d'avant la liaison (historique, sans alerte). */
    hitCount: integer('hit_count'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('mortar_shots_key_idx').on(t.gameId, t.bsmKey), index('mortar_shots_game_idx').on(t.gameId, t.impactAt)],
);

/** Avancement de l'escorte (D77) : une ligne par partie, tenue par le serveur. */
export const escortState = pgTable('escort_state', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  /** Temps passé dans chaque zone d'étape (ms), par identifiant de zone. */
  progress: jsonb('progress').$type<Record<string, number>>().notNull().default({}),
  done: jsonb('done').$type<string[]>().notNull().default([]),
  inside: jsonb('inside').$type<string[]>().notNull().default([]),
  playedMs: integer('played_ms').notNull().default(0),
  /** Victoire décidée si `victoryReason` est rempli. */
  victorySide: text('victory_side'),
  victoryTeamId: uuid('victory_team_id').references(() => teams.id, { onDelete: 'set null' }),
  victoryReason: text('victory_reason'),
  victoryAt: timestamp('victory_at', { withTimezone: true }),
});

/** Mode « Ruée » (D87) : secteurs pris, barre du secteur actif, temps de jeu et victoire. */
export const rushState = pgTable('rush_state', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  /** Secteurs pris, dans l'ordre : identifiant de zone et heure de la prise. */
  captured: jsonb('captured').$type<Array<{ zoneId: string; at: string }>>().notNull().default([]),
  /** Ancienne barre unique (avant les lignes de secteurs) ; n'est plus écrite. */
  progress: doublePrecision('progress').notNull().default(0),
  /** Barre de chaque secteur de la ligne active, de 0 à 1, par identifiant de zone. */
  bars: jsonb('bars').$type<Record<string, number>>().notNull().default({}),
  playedMs: integer('played_ms').notNull().default(0),
  victorySide: text('victory_side'),
  victoryTeamId: uuid('victory_team_id').references(() => teams.id, { onDelete: 'set null' }),
  victoryReason: text('victory_reason'),
  victoryAt: timestamp('victory_at', { withTimezone: true }),
});

/** Photo d'une partie dans la liste de la console (D118) ; à part de `games`, relue à chaque requête. */
export const gameCovers = pgTable('game_covers', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  image: bytea('image').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Images superposées à la carte (D100), importées par l'orga. L'image est gardée telle
 * qu'envoyée (réduite par l'appareil) ; placement, recadrage et opacité sont dans `placement`.
 */
export const mapOverlays = pgTable(
  'map_overlays',
  {
    id: uuid('id').primaryKey(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    image: bytea('image').notNull(),
    imageWidth: integer('image_width').notNull(),
    imageHeight: integer('image_height').notNull(),
    placement: jsonb('placement').$type<Record<string, unknown>>().notNull(),
    visibility: text('visibility').notNull().default('all'),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('map_overlays_game_idx').on(t.gameId)],
);

/** Battle Royale (D99) : graine, temps de jeu, éliminés et vainqueur d'une partie. */
export const brState = pgTable('br_state', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  /** Tirée au premier pas de jeu : cercles et ordre des carrés en découlent. */
  seed: integer('seed').notNull(),
  playedMs: integer('played_ms').notNull().default(0),
  eliminated: jsonb('eliminated').$type<Array<{ membershipId: string; at: string; reason: 'zone' | 'declared' | 'orga' }>>().notNull().default([]),
  victoryTeamId: uuid('victory_team_id').references(() => teams.id, { onDelete: 'set null' }),
  victoryMembershipId: uuid('victory_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
  victoryName: text('victory_name'),
  victoryReason: text('victory_reason'),
  victoryAt: timestamp('victory_at', { withTimezone: true }),
});

/** Économie de perks (D88) : registre des points de commandement (solde = départ + somme). */
export const commandLedger = pgTable(
  'command_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    /** Source d'objectif, `perk` ou `orga`. */
    reason: text('reason').notNull(),
    detail: text('detail').notNull().default(''),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('command_ledger_team_idx').on(t.gameId, t.teamId, t.at)],
);

/** Temps de jeu compté et victoire (D76) : une ligne par partie. */
export const flagScoreState = pgTable('flag_score_state', {
  gameId: uuid('game_id').primaryKey().references(() => games.id, { onDelete: 'cascade' }),
  playedMs: integer('played_ms').notNull().default(0),
  /** Victoire décidée si `victoryReason` est rempli ; équipe nulle = égalité. */
  victoryTeamId: uuid('victory_team_id').references(() => teams.id, { onDelete: 'set null' }),
  victoryReason: text('victory_reason'),
  victoryAt: timestamp('victory_at', { withTimezone: true }),
});

/** Dotations de perks (§3.5) : une équipe, un perk, quota, grades, cooldown, réglages. */
export const perkGrants = pgTable(
  'perk_grants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    perkId: text('perk_id').notNull(),
    uses: integer('uses'),
    allowedLevels: integer('allowed_levels').array().notNull(),
    cooldownSec: integer('cooldown_sec').notNull().default(300),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('perk_grants_team_perk_idx').on(t.teamId, t.perkId)],
);

/** Perks lancés (§5) : réglages figés au lancement, horodatage serveur ; rejoués par le replay. */
export const perkActivations = pgTable(
  'perk_activations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    perkId: text('perk_id').notNull(),
    teamId: uuid('team_id').notNull().references(() => teams.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    launchedBy: text('launched_by').notNull(),
    lon: doublePrecision('lon').notNull(),
    lat: doublePrecision('lat').notNull(),
    radius: doublePrecision('radius').notNull(),
    params: jsonb('params').$type<Record<string, unknown>>().notNull().default({}),
    /** Perks de drapeau (D71) : le drapeau visé. */
    flagId: uuid('flag_id').references(() => flags.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    neutralizedAt: timestamp('neutralized_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (t) => [index('perk_activations_game_idx').on(t.gameId, t.endsAt), index('perk_activations_team_idx').on(t.teamId, t.perkId, t.createdAt)],
);

/**
 * Clés API des applications tierces (§10). Elles agissent au nom d'un compte
 * orga, limitées à des droits (scopes) et éventuellement à des parties.
 * Seul le hachage est gardé ; la clé n'est montrée qu'une fois.
 */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    name: text('name').notNull(),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    /** Null si le compte qui l'a créée a été supprimé (D108) : la clé reste à son propriétaire. */
    createdBy: uuid('created_by').references(() => accounts.id, { onDelete: 'set null' }),
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().notNull(),
    gameIds: uuid('game_ids').array(),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('api_keys_hash_uq').on(t.keyHash)],
);

/** Webhooks sortants d'une partie (§10) : événements choisis, corps signé HMAC. */
export const webhooks = pgTable(
  'webhooks',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    events: text('events').array().notNull(),
    /** Secret partagé de signature : il faut le clair pour signer, il n'est montré qu'à la création. */
    secret: text('secret').notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by').references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    lastStatus: integer('last_status'),
    lastError: text('last_error'),
    lastDeliveryAt: timestamp('last_delivery_at', { withTimezone: true }),
    /** Échecs consécutifs ; au-delà d'un seuil le webhook se désactive. */
    failures: integer('failures').notNull().default(0),
  },
  (t) => [index('webhooks_game_idx').on(t.gameId)],
);

/**
 * Bons points et avertissements du Marshall (D93) : à un joueur ou à une unité.
 * Historisés pour le replay et le bilan ; effacés avec la partie.
 */
export const refereeNotes = pgTable(
  'referee_notes',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    targetMembershipId: uuid('target_membership_id').references(() => memberships.id, { onDelete: 'cascade' }),
    targetUnitId: uuid('target_unit_id').references(() => units.id, { onDelete: 'set null' }),
    /** Équipe visée (celle du joueur ou de l'unité), pour le journal et le bilan. */
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    note: text('note'),
    byMembershipId: uuid('by_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    byAccountId: uuid('by_account_id').references(() => accounts.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('referee_notes_game_idx').on(t.gameId)],
);

/**
 * Missions (D94) : préparées par l'orga, montrées aux seuls destinataires une fois
 * attribuées. Destinataires figés à l'attribution (accusés de réception, comme un ordre).
 */
export const missions = pgTable(
  'missions',
  {
    id: id(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** Phases (D120) : texte, photos et icônes de chacune, heure à laquelle elle a été faite. */
    phases: jsonb('phases').$type<MissionPhase[]>().notNull().default([]),
    progressive: boolean('progressive').notNull().default(false),
    photoIds: jsonb('photo_ids').$type<string[]>().notNull().default([]),
    icons: jsonb('icons').$type<MissionIcon[]>().notNull().default([]),
    zoneId: uuid('zone_id').references(() => zones.id, { onDelete: 'set null' }),
    durationMin: integer('duration_min'),
    failOnTimeout: boolean('fail_on_timeout').notNull().default(true),
    /** Décompte : échéance partie en cours, sinon temps restant. */
    dueAt: timestamp('due_at', { withTimezone: true }),
    remainingMs: integer('remaining_ms'),
    rewardScore: integer('reward_score').notNull().default(0),
    rewardCommand: integer('reward_command').notNull().default(0),
    launch: jsonb('launch').$type<MissionLaunch>(),
    report: jsonb('report').$type<MissionReport>(),
    lon: doublePrecision('lon'),
    lat: doublePrecision('lat'),
    status: text('status').notNull().default('draft'),
    target: text('target'),
    teamId: uuid('team_id').references(() => teams.id, { onDelete: 'set null' }),
    unitId: uuid('unit_id').references(() => units.id, { onDelete: 'set null' }),
    membershipId: uuid('membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    targetName: text('target_name'),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    scoreDelta: integer('score_delta').notNull().default(0),
    commandDelta: integer('command_delta').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('missions_game_idx').on(t.gameId)],
);

export const missionRecipients = pgTable(
  'mission_recipients',
  {
    missionId: uuid('mission_id').notNull().references(() => missions.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id').notNull().references(() => memberships.id, { onDelete: 'cascade' }),
    ackAt: timestamp('ack_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.missionId, t.membershipId] })],
);

/**
 * Terrains enregistrés (D96) : modèle de partie au compte de l'orga, comme les QR de drapeaux.
 * `data` suit `terrainDataSchema` (shared/terrain.ts).
 */
export const terrains = pgTable(
  'terrains',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('terrains_account_idx').on(t.accountId)],
);

/**
 * Signalements de contenus par les joueurs (règle Apple 1.2, D108), traités par l'orga.
 * `excerpt` fige le contenu au signalement : il reste lisible si le contenu est retiré ensuite.
 */
export const contentReports = pgTable(
  'content_reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    gameId: uuid('game_id').notNull().references(() => games.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    targetId: uuid('target_id').notNull(),
    reason: text('reason').notNull(),
    comment: text('comment').notNull().default(''),
    excerpt: text('excerpt').notNull().default(''),
    reporterMembershipId: uuid('reporter_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    reporterName: text('reporter_name').notNull(),
    targetMembershipId: uuid('target_membership_id').references(() => memberships.id, { onDelete: 'set null' }),
    targetName: text('target_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    action: text('action'),
  },
  (t) => [index('content_reports_game_idx').on(t.gameId, t.createdAt)],
);
