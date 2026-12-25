import { z } from 'zod';

/**
 * Notifications app fermée (D144). L'adresse d'un navigateur est une URL que le serveur appellera : seuls les
 * services d'envoi des navigateurs sont admis, jamais une adresse choisie par l'appelant.
 */
export const WEB_PUSH_HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', '.notify.windows.com'] as const;

export const isWebPushEndpoint = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'https:' && !url.port && !url.username && WEB_PUSH_HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h));
};

/** Joueurs bloqués sur l'appareil (D108) : leurs messages ne doivent pas non plus arriver en notification. */
const blocked = z.array(z.uuid()).max(200).default([]);

export const pushTargetSchema = z.discriminatedUnion('platform', [
  z.object({
    platform: z.literal('web'),
    token: z.string().max(1000).refine(isWebPushEndpoint, 'Service de notification inconnu.'),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    blocked,
  }),
  z.object({ platform: z.literal('android'), token: z.string().min(20).max(4096), blocked }),
  z.object({ platform: z.literal('ios'), token: z.string().regex(/^[0-9a-fA-F]{64,200}$/), blocked }),
]);
export type PushTarget = z.input<typeof pushTargetSchema>;
