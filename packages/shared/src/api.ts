import { z } from 'zod';
import { patchOf } from './patch.js';

/* ---------- Clés API (§10) ---------- */

/**
 * Ressources de l'API ouverte : chaque route en relève d'une (par son tag
 * OpenAPI), en lecture (GET) ou en écriture (le reste). Une clé n'ouvre que
 * les droits cochés ; une route sans ressource (connexion, espace joueur)
 * lui est fermée.
 */
export const API_RESOURCES = ['games', 'live', 'objects', 'messages', 'webhooks', 'export'] as const;
export type ApiResource = (typeof API_RESOURCES)[number];
export const API_SCOPES = API_RESOURCES.flatMap((r) => [`${r}:read`, `${r}:write`] as const) as `${ApiResource}:${'read' | 'write'}`[];
export const apiScopeSchema = z.enum(API_SCOPES as [string, ...string[]]);
export type ApiScope = `${ApiResource}:${'read' | 'write'}`;

/** Tag OpenAPI → ressource. Absent = route fermée aux clés. */
export const TAG_RESOURCE: Record<string, ApiResource> = {
  parties: 'games',
  'équipes': 'games',
  grades: 'games',
  membres: 'games',
  orbat: 'games',
  zones: 'games',
  perks: 'games',
  drapeaux: 'games',
  escorte: 'games',
  ruee: 'games',
  'battle-royale': 'games',
  images: 'objects',
  mortier: 'live',
  medical: 'live',
  invitations: 'games',
  'temps réel': 'live',
  replay: 'live',
  carte: 'objects',
  drones: 'objects',
  chat: 'messages',
  ordres: 'messages',
  signalements: 'messages',
  arbitrage: 'games',
  missions: 'games',
  terrains: 'games',
  webhooks: 'webhooks',
  exports: 'export',
};

/** Droit demandé par une route. Pur. */
export function routeScope(tags: readonly string[] | undefined, method: string): ApiScope | null {
  const resource = tags?.map((t) => TAG_RESOURCE[t]).find(Boolean);
  if (!resource) return null;
  return `${resource}:${method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD' ? 'read' : 'write'}`;
}

/** Préfixe des clés : reconnaissable dans un fichier de config ou un dépôt. */
export const API_KEY_PREFIX = 'bse_';

export const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(80),
  /** Compte orga au nom duquel la clé agit (ses parties seulement). Vide = soi-même. */
  ownerEmail: z.email().nullable().default(null),
  scopes: z.array(apiScopeSchema).min(1).max(API_SCOPES.length),
  /** Restreindre à certaines parties ; null = toutes celles du propriétaire. */
  gameIds: z.array(z.uuid()).max(50).nullable().default(null),
});
export type CreateApiKey = z.input<typeof createApiKeySchema>;

export const apiKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Début de la clé, pour la reconnaître ; la clé entière n'est montrée qu'à la création. */
  prefix: z.string(),
  ownerEmail: z.string(),
  scopes: z.array(apiScopeSchema),
  gameIds: z.array(z.uuid()).nullable(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type ApiKey = z.infer<typeof apiKeySchema>;
export const createdApiKeySchema = z.object({ apiKey: apiKeySchema, secret: z.string() });

/* ---------- Webhooks (§10) ---------- */

export const WEBHOOK_EVENTS = [
  'game.status',
  'member.joined',
  'member.removed',
  'zone.enter',
  'zone.exit',
  'perk.activated',
  'perk.neutralized',
  'flag.captured',
  'flag.score_adjusted',
  'flag.victory',
  'escort.zone',
  'escort.victory',
  'rush.captured',
  'rush.returned',
  'rush.victory',
  'br.eliminated',
  'br.victory',
  'mortar.impact',
  'medic.draw',
  'message.created',
  'order.created',
  'mission.assigned',
  'mission.resolved',
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const webhookEventSchema = z.enum(WEBHOOK_EVENTS);

export const webhookInputSchema = z.object({
  url: z.url({ protocol: /^https?$/ }).max(500),
  events: z.array(webhookEventSchema).min(1).max(WEBHOOK_EVENTS.length),
  active: z.boolean().default(true),
});
export type WebhookInput = z.input<typeof webhookInputSchema>;
export const webhookPatchSchema = patchOf(webhookInputSchema);

export const webhookSchema = z.object({
  id: z.uuid(),
  gameId: z.uuid(),
  url: z.string(),
  events: z.array(webhookEventSchema),
  active: z.boolean(),
  createdAt: z.string(),
  lastStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  lastDeliveryAt: z.string().nullable(),
  failures: z.number().int(),
});
export type Webhook = z.infer<typeof webhookSchema>;
export const createdWebhookSchema = z.object({ webhook: webhookSchema, secret: z.string() });

/** Corps envoyé à un webhook. Signé : `X-BSE-Signature: sha256=HMAC(secret, "<timestamp>.<corps>")`. */
export const webhookPayloadSchema = z.object({
  id: z.uuid(),
  event: z.union([webhookEventSchema, z.literal('ping')]),
  gameId: z.uuid(),
  occurredAt: z.string(),
  data: z.record(z.string(), z.unknown()),
});
export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

/** Type du journal → événement public. Pur. */
export const JOURNAL_WEBHOOK_EVENT: Partial<Record<string, WebhookEvent>> = {
  zone_enter: 'zone.enter',
  zone_exit: 'zone.exit',
  perk_activated: 'perk.activated',
  perk_neutralized: 'perk.neutralized',
  flag_captured: 'flag.captured',
  score_adjusted: 'flag.score_adjusted',
  mission_assigned: 'mission.assigned',
  mission_resolved: 'mission.resolved',
  flag_victory: 'flag.victory',
  escort_step: 'escort.zone',
  escort_victory: 'escort.victory',
  rush_captured: 'rush.captured',
  rush_returned: 'rush.returned',
  rush_victory: 'rush.victory',
  br_eliminated: 'br.eliminated',
  br_victory: 'br.victory',
  mortar_impact: 'mortar.impact',
  medic_draw: 'medic.draw',
  player_removed: 'member.removed',
  player_left: 'member.removed',
};

/* ---------- Références externes (§10) ---------- */

/** Entités qui portent des `external_refs` : de quoi relier un objet d'une autre app. */
export const EXTERNAL_REF_ENTITIES = ['game', 'team', 'unit', 'member'] as const;
export type ExternalRefEntity = (typeof EXTERNAL_REF_ENTITIES)[number];
/** `{ "<app>": "<identifiant chez elle>" }`, ex. `{ "meshtastic": "!a1b2c3d4" }`. */
export const externalRefsSchema = z
  .record(z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,39}$/i, 'Clé : lettres, chiffres, « _ . - », 40 caractères au plus.'), z.string().max(200))
  .refine((r) => Object.keys(r).length <= 20, { message: '20 références au plus.' });
export type ExternalRefs = z.infer<typeof externalRefsSchema>;
export const externalRefEntrySchema = z.object({ entity: z.enum(EXTERNAL_REF_ENTITIES), id: z.uuid(), refs: externalRefsSchema });
export type ExternalRefEntry = z.infer<typeof externalRefEntrySchema>;
